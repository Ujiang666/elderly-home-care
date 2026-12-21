package com.elderlyhomecare.backend;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import com.elderlyhomecare.backend.CareRuntime.Context;

@Service
public class TemperatureAdviceService {
    private final CareRuntime runtime;
    private final Store db;
    private final CareService service;

    TemperatureAdviceService(CareRuntime runtime) {
        this.runtime=runtime;
        db=runtime.db;
        service=runtime.service;
    }

    public Map<String,Object> advise(long room) {
        return evaluate(room,runtime.load(false),false);
    }

    private double target(Map<String,Object> input,Map<String,Object> result,List<String> reasons) {
        String season=input.get("season").toString();
        double outside=((Number)input.get("outdoorTemperature")).doubleValue();
        double min=((Number)input.get("comfortMin")).doubleValue();
        double max=((Number)input.get("comfortMax")).doubleValue();
        boolean winter=season.equals("WINTER"), summer=season.equals("SUMMER");
        double low=Math.max(min,winter?18:summer?24:20);
        double high=Math.min(max,winter?22:summer?28:26);
        if(low>high) {
            low=min;
            high=max;
            reasons.add("季节建议与舒适区间不重叠，采用家人设定的舒适区间");
        }
        result.put("band",Map.of("min",low,"max",high));
        double value=(low+high)/2;
        if(winter) value=low+1+(outside<=0?0.5:0);
        if(summer) value=high-1-(outside>=35?0.5:0);
        reasons.add((winter?"冬季":summer?"夏季":"春秋季")+"室外 "+outside+"℃，调节区间 "+low+"～"+high+"℃");
        if("SLEEP".equals(input.get("scene")) && (winter||summer)) {
            value+=winter?-1:1;
            reasons.add("睡眠时冬季下调、夏季上调 1℃，限制在调节区间内");
        }
        double target=Math.clamp(Math.round(Math.clamp(value,low,high)*2)/2.0,16,30);
        reasons.add("目标 "+target+"℃，滞回 ±1℃");
        return target;
    }

    private boolean stale(Object timestamp) {
        Instant sampled=timestamp instanceof java.sql.Timestamp ts ? ts.toInstant()
            : ((LocalDateTime)timestamp).atZone(ZoneId.systemDefault()).toInstant();
        return sampled.isBefore(Instant.now().minusSeconds(120));
    }

    Map<String,Object> evaluate(long room,Context ctx,boolean dispatch) {
        var result=new LinkedHashMap<String,Object>();
        var input=new LinkedHashMap<String,Object>();
        result.put("roomName",service.field(service.required(db.room(room),"房间"),"NAME"));
        result.put("roomId",room);
        result.put("input",input);
        result.put("evaluatedAt",ctx.now.toString());
        result.put("hysteresis",1);
        var comfort=ctx.comfort(room);
        input.putAll(service.output(db.environment()));
        input.put("roomId",room);
        input.put("comfortMin",comfort.get("minTemperature"));
        input.put("comfortMax",comfort.get("maxTemperature"));
        input.put("manualOverride",ctx.manual(room));
        input.put("scene",ctx.state.get("scene"));
        result.put("manualOverrideUntil",comfort.get("manualOverrideUntil"));
        var reasons=new ArrayList<String>();
        if(ctx.state.containsKey("expired:"+room)) reasons.add("手动接管已到期，按最新读数重新判断");
        double target=target(input,result,reasons);
        result.put("targetTemperature",target);
        result.put("suggestedTargetTemperature",target);

        var sample=db.latestSample(room);
        var devices=service.outputList(db.roomDevices(room));
        var sensor=devices.stream().filter(d->"SENSOR".equals(d.get("type")) &&
            (sample==null || d.get("id").equals(service.field(sample,"SENSOR_ID")))).findFirst().orElse(Map.of());
        var ac=devices.stream().filter(d->"AC".equals(d.get("type"))).findFirst().orElse(Map.of());
        boolean online=Boolean.TRUE.equals(ac.get("online"));
        boolean sensorOnline=Boolean.TRUE.equals(sensor.get("online"));
        var state=service.decode(ac.getOrDefault("stateJson","{}").toString());
        Object sampled=sample==null?null:service.field(sample,"SAMPLED_AT");
        boolean stale=sampled!=null && stale(sampled);
        var temp=sample==null?null:(Number)service.field(sample,"TEMPERATURE");
        var humidity=sample==null?null:(Number)service.field(sample,"HUMIDITY");
        input.put("temperature",temp);
        input.put("humidity",humidity);
        input.put("sampledAt",sampled);
        input.put("sensorOnline",sensorOnline);
        input.put("stale",stale);
        input.put("acState",state);
        result.put("acDeviceId",ac.get("id"));
        result.put("acOnline",online);
        String action;
        String reason;
        var desired=new LinkedHashMap<String,Object>();
        int threshold=ctx.setting("humidityHigh");
        if("AWAY".equals(input.get("scene"))) {
            action="OFF"; reason="离家期间暂停自动温控";
        } else if(ctx.manual(room)) {
            action="PAUSED_MANUAL"; reason="手动接管中，暂停自动调节";
        } else if(!sensorOnline || stale) {
            action="PAUSED_SENSOR"; reason=!sensorOnline?"温湿度传感器离线或缺失":"读数超过两分钟未更新";
        } else if(temp==null) {
            action="NO_DATA"; reason="等待首次采样";
        } else if(!online) {
            action="PAUSED_DEVICE"; reason="空调离线或缺失";
        } else if(Math.abs(temp.doubleValue()-target)>1) {
            boolean cold=temp.doubleValue()<target;
            action=cold?"HEAT":"COOL";
            reason="室温 "+temp+"℃"+(cold?" 低于 "+(target-1)+"℃，制热":" 高于 "+(target+1)+"℃，制冷");
            desired.put("mode",action);
            desired.put("targetTemperature",target);
            desired.put("power",true);
        } else if(humidity.doubleValue()>threshold) {
            action="DEHUMIDIFY"; reason="温度在滞回区间，湿度超过 "+threshold+"%，除湿";
            desired.put("mode","DRY");
            desired.put("power",true);
        } else {
            action="HOLD"; reason="温度在滞回区间，保持当前状态";
            if("DRY".equals(state.get("mode")) && Boolean.TRUE.equals(state.get("power")) && humidity.doubleValue()<=threshold-5) {
                desired.put("power",false);
                reason="湿度已回落，结束除湿";
            } else if(Set.of("SPRING","AUTUMN").contains(input.get("season")) && Boolean.FALSE.equals(state.get("power"))) {
                action="VENTILATE"; reason="春秋季温度适宜，建议自然通风";
            }
        }
        reasons.add(reason);
        result.put("action",action);
        result.put("automatic",Set.of("HEAT","COOL","DEHUMIDIFY","HOLD","VENTILATE").contains(action));
        result.put("explanation",reason);
        result.put("reasons",reasons);
        if(!ac.isEmpty()) {
            long id=service.number(ac.get("id"),"id");
            if(dispatch && !desired.isEmpty() && db.outstanding(id)==0) {
                desired.forEach((cap,value)->{
                    Object current=state.get(cap);
                    if(value instanceof Number number && current instanceof Number old && number.doubleValue()==old.doubleValue()) return;
                    if(!value.equals(current)) service.submit(id,Map.of("capability",cap,"value",value));
                });
            }
            var latest=db.latestCommand(id);
            if(latest!=null) {
                var last=service.output(latest);
                last.put("value",last.get("requestedValue"));
                last.put("at",last.get("updatedAt"));
                result.put("lastCommand",last);
            }
        }
        return result;
    }
}
