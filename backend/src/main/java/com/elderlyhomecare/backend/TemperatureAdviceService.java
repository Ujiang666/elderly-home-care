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
            low=high=Math.clamp(min,winter?18.0:summer?24.0:20.0,winter?22.0:summer?28.0:26.0);
            reasons.add("舒适区间 "+min+"～"+max+"℃ 与季节范围无交集，取最近的季节边界 "+low+"℃");
        }
        result.put("band",Map.of("min",low,"max",high));
        double value=(low+high)/2;
        if(winter) value=(low+high)/2+(outside<=0?0.5:outside>=12?-0.5:0);
        if(summer) value=(low+high)/2-(outside>=35?0.5:outside<=25?-0.5:0);
        reasons.add((winter?"冬季":summer?"夏季":"春秋季")+"室外 "+outside+"℃，调节区间 "+low+"～"+high+"℃");
        if(input.get("temperature") instanceof Number reading && Boolean.TRUE.equals(input.get("sensorOnline")) && Boolean.FALSE.equals(input.get("stale"))) {
            double delta=reading.doubleValue()-Math.clamp(value,low,high);
            double adjust=delta<=-2?0.5:delta>=2?-0.5:0;
            value+=adjust;
            if(input.get("humidity") instanceof Number rh && rh.doubleValue()>((Number)input.get("humidityThreshold")).doubleValue()) {
                double correction=winter?0.5:summer?-0.5:delta<0?0.5:-0.5;
                value+=correction;
                if(correction!=0) reasons.add("湿度 "+rh+"% 超过除湿阈值，目标温度修正 "+correction+"℃");
            }
            reasons.add("室温 "+reading+"℃，与基准相差至少 2℃ 时反向补偿 0.5℃，本次修正 "+adjust+"℃");
        }
        if("SLEEP".equals(input.get("scene")) && (winter||summer)) {
            value+=winter?-1:1;
            reasons.add("睡眠时冬季下调、夏季上调 1℃，限制在调节区间内");
        }
        if("SLEEP".equals(input.get("scene")) && input.get("sleepPreference") instanceof Number preference) {
            value=preference.doubleValue();
            reasons.add("睡眠偏好 "+value+"℃，按当前季节和舒适范围限温");
        }
        double target=Math.clamp(Math.round(value*2)/2.0,low,high);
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
        input.put("lightLevel",ctx.roomLight(room,service.number(input.get("lightLevel"),"lightLevel")));
        input.put("roomId",room);
        input.put("comfortMin",comfort.get("minTemperature"));
        input.put("comfortMax",comfort.get("maxTemperature"));
        input.put("manualOverride",ctx.manual(room));
        input.put("scene",ctx.state.get("scene"));
        result.put("manualOverrideUntil",comfort.get("manualOverrideUntil"));
        var reasons=new ArrayList<String>();
        if(ctx.state.containsKey("expired:"+room)) reasons.add("手动接管已到期，按最新读数重新判断");

        input.put("humidityThreshold",ctx.setting("humidityHigh"));
        var devices=service.outputList(db.roomDevices(room));
        var sensor=ctx.primary(room,"SENSOR",devices);
        var ac=ctx.primary(room,"AC",devices);
        if(!ac.isEmpty()) input.put("sleepPreference",Habits.preference(ctx,ac.get("id")));
        var sample=sensor.isEmpty()?null:db.sensorSample(room,service.number(sensor.get("id"),"sensor"));
        result.put("sensorId",sensor.get("id"));
        result.put("sampleId",sample==null?0:service.field(sample,"ID"));
        result.put("ranges",comfort.get("ranges"));
        boolean online=Boolean.TRUE.equals(ac.get("online"));
        boolean sensorOnline=Boolean.TRUE.equals(sensor.get("online"));
        var state=service.decode(ac.getOrDefault("stateJson","{}").toString());
        Object sampled=sample==null?null:service.field(sample,"SAMPLED_AT");
        boolean stale=sampled!=null && stale(sampled);
        var temp=sample==null?null:(Number)service.field(sample,"TEMPERATURE");
        var humidity=sample==null?null:(Number)service.field(sample,"HUMIDITY");
        input.put("temperature",temp);
        input.put("humidity",humidity);
        input.put("sensorOnline",sensorOnline);
        input.put("stale",stale);
        double target=target(input,result,reasons);
        result.put("targetTemperature",target);
        result.put("suggestedTargetTemperature",target);
        input.put("sampledAt",sampled);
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
                String batch="autoBatch:"+id;
                String failures="autoFailures:"+id;
                if(ctx.state.remove(batch) instanceof List<?> previous) {
                    boolean failed=previous.stream().map(key->db.command(key.toString()))
                        .anyMatch(cmd->cmd==null || !"SUCCESS".equals(service.field(cmd,"STATUS")));
                    ctx.state.put(failures,failed?ctx.stamp(failures)+1:0);
                }
                var sent=new java.util.ArrayList<String>();
                desired.forEach((cap,value)->{
                    Object current=state.get(cap);
                    if(value instanceof Number number && current instanceof Number old && number.doubleValue()==old.doubleValue()) return;
                    if(!value.equals(current)) {
                        var submitted=service.submit(id,Map.of("capability",cap,"value",value));
                        sent.add(service.field(submitted,"REQUEST_ID").toString());
                    }
                });
                if(!sent.isEmpty()) ctx.state.put(batch,sent);
                else ctx.state.remove(failures);
            } else if(dispatch && desired.isEmpty()) {
                ctx.state.remove("autoFailures:"+id);
                ctx.state.remove("autoBatch:"+id);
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
