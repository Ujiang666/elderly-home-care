package com.elderlyhomecare.backend;

import java.util.*;
import java.time.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.elderlyhomecare.backend.CareRuntime.Context;

@Service
class CareEvents {
    private final CareRuntime runtime;
    private final CareService care;
    private final Store db;

    CareEvents(CareRuntime runtime) {
        this.runtime=runtime;
        care=runtime.service;
        db=runtime.db;
    }

    private void signal(Context ctx,long room,String type,boolean active,String message,String reason) {
        String key="active:"+type+":"+room;
        if(active==ctx.state.containsKey(key)) return;
        event(ctx,type,Map.of("roomId",room),active,message,reason);
        if(active) ctx.state.put(key,true);
        else ctx.state.remove(key);
    }

    // Only fresh samples advance sustained temperature and humidity alarms.
    private void sustained(Context ctx,long room,String type,boolean condition,long sample,int minutes,String message,String rule) {
        String key="since:"+type+":"+room;
        if(!condition || ctx.stamp(key)>ctx.millis() || !rule.equals(ctx.state.get(key+":rule"))) {
            ctx.state.remove(key);
            ctx.state.remove(key+":rule");
            ctx.state.remove(key+":sample");
            signal(ctx,room,type,false,"","");
        }
        if(!condition) return;
        ctx.state.putIfAbsent(key,ctx.millis());
        ctx.state.putIfAbsent(key+":rule",rule);
        ctx.state.putIfAbsent(key+":sample",sample);
        if(ctx.millis()-ctx.stamp(key)>=minutes*60000L && (sample==0 || sample!=ctx.stamp(key+":sample")))
            signal(ctx,room,type,true,message,rule+"，持续 "+minutes+" 分钟");
    }

    void climate(Context ctx,long room,Map<String,Object> advice,long sample) {
        var input=(Map<?,?>)advice.get("input");
        String name=String.valueOf(advice.get("roomName"));
        boolean fresh=sample!=0 && Boolean.TRUE.equals(input.get("sensorOnline")) && Boolean.FALSE.equals(input.get("stale"));
        double t=fresh && input.get("temperature") instanceof Number n?n.doubleValue():Double.NaN;
        double h=fresh && input.get("humidity") instanceof Number n?n.doubleValue():Double.NaN;
        boolean away="AWAY".equals(input.get("scene"));
        boolean extreme=t<ctx.setting("extremeLow") || t>ctx.setting("extremeHigh");
        sustained(ctx,room,"TEMP_EXTREME",extreme,sample,ctx.setting("extremeMinutes"),name+"室温严重异常",
            "低于 "+ctx.setting("extremeLow")+"℃ 或高于 "+ctx.setting("extremeHigh")+"℃");
        boolean ordinary=!away && !extreme;
        int low=ctx.setting("tempLow"),high=ctx.setting("tempHigh"),humid=ctx.setting("humidityAlert");
        sustained(ctx,room,"TEMP_LOW",ordinary && t<low,sample,ctx.setting("lowMinutes"),name+"室温过低","低于 "+low+"℃");
        sustained(ctx,room,"TEMP_HIGH",ordinary && t>high,sample,ctx.setting("highMinutes"),name+"室温过高","高于 "+high+"℃");
        sustained(ctx,room,"HUMID_HIGH",!away && h>humid,sample,ctx.setting("humidMinutes"),name+"湿度过高","超过 "+humid+"%");
        String action=String.valueOf(advice.get("action"));
        signal(ctx,room,"AC_FAILED",ctx.stamp("autoFailures:"+advice.get("acDeviceId"))>=ctx.setting("failureLimit"),
            name+"空调控制连续失败","自动调节连续失败 "+ctx.setting("failureLimit")+" 次，请检查空调");
        boolean interrupted=advice.get("acDeviceId")!=null && Set.of("PAUSED_SENSOR","NO_DATA","PAUSED_DEVICE").contains(action);
        sustained(ctx,room,"CLIMATE_PAUSED",interrupted,0,ctx.setting("pauseMinutes"),name+"自动温控中断",String.valueOf(advice.get("explanation")));

        var ac=(Map<?,?>)input.get("acState");
        boolean running=("HEAT".equals(action)||"COOL".equals(action)) && Boolean.TRUE.equals(ac.get("power"))
            && (action.equals(ac.get("mode")) || "AUTO".equals(ac.get("mode"))) && Double.isFinite(t);
        String key="performance:"+room;
        int minutes=ctx.setting("ineffectiveMinutes");
        double minimum=((Number)ctx.settings.get("minChange")).doubleValue();
        String cycle=advice.get("acDeviceId")+":"+action+":"+ac.get("mode")+":"+minutes+":"+minimum;
        if(!running || !cycle.equals(ctx.state.get(key)) || ctx.stamp(key+":start")>ctx.millis()) {
            signal(ctx,room,"AC_WEAK",false,"","");
            ctx.state.remove(key);
            if(!running) return;
        } else {
            if(sample==ctx.stamp(key+":sample") || ctx.millis()-ctx.stamp(key+":start")<minutes*60000L) return;
            double delta=(t-((Number)ctx.state.get(key+":temp")).doubleValue())*("HEAT".equals(action)?1:-1);
            boolean weak=delta+1e-8<minimum;
            signal(ctx,room,"AC_WEAK",weak,name+"温控效果不佳",
                ("HEAT".equals(action)?"制热后升温":"制冷后降温")+minutes+" 分钟内不足 "+minimum+"℃");
            if(weak) return;
        }
        ctx.state.put(key,cycle);
        ctx.state.put(key+":start",ctx.millis());
        ctx.state.put(key+":sample",sample);
        ctx.state.put(key+":temp",t);
    }

    private void event(Context ctx,String type,Map<String,Object> device,boolean active,String message,String reason) {
        String key=type+":"+device.getOrDefault("id",device.getOrDefault("roomId",0));
        var existing=runtime.repo.activeAlert(
            (rs,index)->care.decode(rs.getString(1)),key);
        String at=ctx.now.toString();
        if(!active) {
            if(!existing.isEmpty()) {
                var alert=existing.getFirst();
                alert.put("resolvedAt",at);
                runtime.repo.resolveAlert(care.encode(alert),key);
            }
            return;
        }
        if(existing.isEmpty()) {
            String level=switch(type) { case "GAS","TEMP_EXTREME" -> "URGENT"; case "NIGHT_LIGHT" -> "INFO"; default -> "WARN"; };
            var alert=new HashMap<String,Object>();
            alert.put("type",type);
            if(!"URGENT".equals(level)) {
                alert.put("mutedForElder",Boolean.TRUE.equals(ctx.state.get("elderMuted")));
                var local=ctx.local();
                String day=local.toLocalDate().toString();
                if(!day.equals(ctx.state.get("noticeDay"))) {
                    ctx.state.put("noticeDay",day);
                    ctx.state.put("noticeCount",0);
                }
                long last=ctx.stamp("notice:"+key);
                boolean silent=local.getHour()>=22 || local.getHour()<7 || ctx.stamp("noticeCount")>=3
                    || (last>0 && ctx.millis()-last<1800000);
                alert.put("silent",silent);
                if(!silent) {
                    ctx.state.put("noticeCount",ctx.stamp("noticeCount")+1);
                    ctx.state.put("notice:"+key,ctx.millis());
                }
            }
            alert.put("level",level);
            alert.put("message",message);
            alert.put("reason",reason);
            alert.put("firstAt",at);
            alert.put("lastAt",at);
            alert.put("count",1);
            alert.put("readBy",List.of());
            if(device.containsKey("id")) {
                alert.put("deviceId",device.get("id"));
                alert.put("deviceName",device.get("name"));
                }
            if(device.containsKey("roomId")) {
                alert.put("roomId",device.get("roomId"));
                alert.put("roomName",care.field(db.room(care.number(device.get("roomId"),"roomId")),"NAME"));
            }
            runtime.repo.insertAlert(key,care.encode(alert));
        } else {
            var alert=existing.getFirst();
            alert.put("lastAt",at);
            alert.put("count",care.number(alert.get("count"),"count")+1);
            alert.put("message",message);
            runtime.repo.updateActiveAlert(care.encode(alert),key);
        }
    }

    @org.springframework.beans.factory.annotation.Value("${home.owner:}") private String creator;
    @org.springframework.beans.factory.annotation.Value("${home.role:ELDER}") private String creatorRole;
    boolean preparing(String member) {
        return "CHILD".equals(creatorRole) && creator.equals(member) &&
            runtime.repo.elderCount()==0;
    }

    Map<String,Object> privacy(String member) {
        if(preparing(member)) return Map.of("granted",true,"preparing",true);
        var permissions=runtime.repo.permissions(
            (rs,i)->rs.getBoolean(1),member);
        if(!permissions.isEmpty())return Map.of("granted",permissions.getFirst());
        if(!"child".equals(member))return Map.of("granted",false);
        var rows=runtime.repo.legacyPrivacy(
            (rs,i)->Map.<String,Object>of("granted",rs.getBoolean(1),"changedAt",rs.getTimestamp(2).toInstant().toString()));
        return rows.isEmpty()?Map.of("granted",false):rows.getFirst();
    }

    boolean muted() { return Boolean.TRUE.equals(runtime.load(false).state.get("elderMuted")); }

    @Transactional
    public void mute(boolean muted) {
        var ctx=runtime.load(true);
        ctx.state.put("elderMuted",muted);
        ctx.save();
    }

    @Transactional
    public Map<String,Object> share(Authentication user,boolean granted) {
        return share(user,"child",granted);
    }

    @Transactional
    public Map<String,Object> share(Authentication user,String member,boolean granted) {
        if(user.getAuthorities().stream().noneMatch(a->a.getAuthority().equals("ROLE_ELDER")))
            throw new ApiException(HttpStatus.FORBIDDEN,"仅老人可以授权");
        var names=runtime.repo.memberNames(member,user.getName());
        if(names.isEmpty())throw new ApiException(HttpStatus.NOT_FOUND,"成员不在家中");
        runtime.repo.grant(user.getName(),names.getFirst(),granted);
        return privacy(names.getFirst());
    }

    boolean details(Authentication user) {
        return user.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_ELDER")
            || a.getAuthority().equals("ROLE_CHILD") && Boolean.TRUE.equals(privacy(user.getName()).get("granted")));
    }

    private boolean visible(Map<String,Object> alert,Authentication user) {
        boolean admin=user.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_CHILD"));
        return admin ? !"NIGHT_LIGHT".equals(alert.get("type")) || details(user) : !"DEVICE_OFFLINE".equals(alert.get("type"));
    }

    List<Map<String,Object>> alerts(Authentication user,String status) {
        boolean elder=user.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_ELDER"));
        boolean mute=elder && muted();
        var rows=runtime.repo.alerts((rs,index)->{
            var alert=care.decode(rs.getString(2));
            alert.put("id",rs.getLong(1));
            boolean read=((List<?>)alert.remove("readBy")).contains(user.getName());
            boolean withheld=Boolean.TRUE.equals(alert.remove("mutedForElder"));
            if(elder && (mute || withheld) && !"URGENT".equals(alert.get("level"))) alert.put("silent",true);
            if("GAS".equals(alert.get("type")) && !alert.containsKey("resolvedAt") && alert.containsKey("falsePositiveBy")){
                alert.remove("falsePositiveBy");
                read=false;
            }
            boolean silent=Boolean.TRUE.equals(alert.get("silent")) || alert.containsKey("falsePositiveBy");
            alert.put("status",alert.containsKey("resolvedAt")?"RESOLVED":read || silent?"READ":"OPEN");
            return alert;
        });
        return rows.stream().filter(row->visible(row,user))
            .filter(row->!"open".equalsIgnoreCase(status)||"OPEN".equals(row.get("status")))
            .sorted(Comparator.<Map<String,Object>,Boolean>comparing(row->!"OPEN".equals(row.get("status")))
                .thenComparingInt(row->List.of("URGENT","WARN","INFO").indexOf(row.get("level")))
                .thenComparing(row->Instant.parse(row.get("lastAt").toString()),Comparator.reverseOrder()))
            .limit(50).toList();
    }

    @Transactional
    public void read(long id,Authentication user) { updateAlert(id,user,false); }

    @Transactional
    public void markFalse(long id,Authentication user) { updateAlert(id,user,true); }

    @Transactional
    public void undoFalse(long id,Authentication user){updateAlert(id,user,null);}

    private void updateAlert(long id,Authentication user,Boolean falsePositive) {
        var rows=runtime.repo.lockAlert((rs,index)->care.decode(rs.getString(1)),id);
        if(rows.isEmpty() || !visible(rows.getFirst(),user)) throw new ApiException(HttpStatus.NOT_FOUND,"提醒不存在");
        var alert=rows.getFirst();
        if(falsePositive==null){
            if(!user.getName().equals(alert.get("falsePositiveBy")))throw new ApiException(HttpStatus.FORBIDDEN,"只有标记人可以撤销");
            alert.remove("falsePositiveBy");
            alert.remove("falsePositiveAt");
        }else if(falsePositive){
            if("GAS".equals(alert.get("type"))&&!alert.containsKey("resolvedAt"))
                throw new ApiException(HttpStatus.CONFLICT,"燃气报警解除后才能标记误报");
            if(alert.containsKey("falsePositiveBy"))throw new ApiException(HttpStatus.CONFLICT,"已经标记为误报");
            alert.put("falsePositiveBy",user.getName());
            alert.put("falsePositiveAt",Instant.now().toString());
        }else{
            var readers=new HashSet<Object>((List<?>)alert.get("readBy"));
            readers.add(user.getName());
            alert.put("readBy",readers);
        }
        runtime.repo.updateAlert(care.encode(alert),id);
    }

    void offline(Context ctx,Map<String,Object> device) {
        if(Boolean.FALSE.equals(device.get("online")))ctx.state.remove("vacant:"+device.get("id"));
        event(ctx,"DEVICE_OFFLINE",device,Boolean.FALSE.equals(device.get("online")),device.get("name")+"离线","模拟器上报设备离线");
    }

    void sensor(Context ctx,Map<String,Object> device,Map<String,Object> body,boolean gas) {
        String type=gas?"GAS_ALARM":"PRESENCE";
        if(!type.equals(device.get("type"))) throw new IllegalArgumentException("传感器类型不匹配");
        if(!Boolean.TRUE.equals(device.get("online"))) throw new ApiException(HttpStatus.CONFLICT,"传感器离线");
        long id=care.number(device.get("id"),"id");
        var state=care.decode(device.get("stateJson").toString());
        if(gas) {
            boolean alarm=CareRuntime.bool(body.get("alarm"),"alarm");
            state.put("alarm",alarm);
            event(ctx,"GAS",device,alarm,"燃气报警器报警","模拟燃气报警器上报异常");
        } else {
            boolean present=CareRuntime.bool(body.get("presence"),"presence");
            int level=CareRuntime.integer(body.get("activityLevel"),"activityLevel",0,3);
            state.put("presence",present);
            state.put("activityLevel",level);
            Object room=device.get("roomId");
            long reported=System.currentTimeMillis();
            if(present || level>0 || reported-ctx.stamp("presenceReport:"+id)>=30000)ctx.state.remove("vacant:"+id);
            if(!present && level==0)ctx.state.putIfAbsent("vacant:"+id,ctx.millis());
            ctx.state.put("presenceReport:"+id,reported);
            ctx.state.remove((present?"empty:":"present:")+room);
            ctx.state.putIfAbsent((present?"present:":"empty:")+room,ctx.millis());
            ctx.state.putIfAbsent("monitorStart",ctx.millis());
            // 静坐或睡眠也代表在家，但不能重置无活动提醒的计时。
            if((present || level>0) && "AWAY".equals(ctx.state.get("scene"))) {
                ctx.state.remove("scene");
                ctx.state.remove("sceneAt");
                ctx.state.put("activity",ctx.millis());
            }
            if(level>0) {
                ctx.state.put("activity",ctx.millis());
                event(ctx,"INACTIVITY",Map.of(),false,"","");
            }
        }
        String json=care.encode(state);
        db.setState(id,json);
        String key=gas?"alarm":"presence";
        db.addStateHistory(Map.of("deviceId",id,"capability",key,"actualValue",state.get(key).toString(),"stateJson",json));
    }

    void detach(Context ctx,Map<String,Object> device) {
        Object id=device.get("id"), room=device.get("roomId");
        for(String key:List.of("night:","switched:","lightUntil:","presenceReport:","vacant:","heartbeat:")) ctx.state.remove(key+id);
        if("PRESENCE".equals(device.get("type"))) {
            ctx.state.remove("present:"+room);
            ctx.state.remove("empty:"+room);
        }
        for(String type:List.of("DEVICE_OFFLINE","NIGHT_LIGHT","GAS")) event(ctx,type,device,false,"","");
    }

    static boolean isLight(Context ctx,Map<String,Object> device) {
        return "LIGHT".equals(device.get("type")) || ctx.state.containsKey("lightRole:"+device.get("id"));
    }

    static String role(Context ctx,Map<String,Object> device) {
        String key="lightRole:"+device.get("id");
        return String.valueOf(ctx.state.getOrDefault(key,"LIGHT".equals(device.get("type"))?"AUTO":"MANUAL"));
    }

    void manualLight(Context ctx,Map<String,Object> device) {
        Object id=device.get("id");
        ctx.state.put("switched:"+id,ctx.millis());
        ctx.state.put("lightUntil:"+id,ctx.millis()+ctx.setting("takeoverMinutes")*60000L);
        if(ctx.state.containsKey("night:"+id)) {
            if(ctx.state.remove("night:"+id)!=null) event(ctx,"NIGHT_LIGHT",device,false,"","");
        }
    }

    void lighting(Context ctx) {
        if(!ctx.state.containsKey("monitorStart")) return;
        long active=ctx.stamp("activity");
        var now=ctx.local();
        var morning=now.with(CareRuntime.time(ctx.settings.get("nightEnd"),"nightEnd"));
        if(morning.isAfter(now)) morning=morning.minusDays(1);
        long since=Math.max(Math.max(active,ctx.stamp("monitorStart")),morning.toInstant().toEpochMilli());
        double hours=((Number)ctx.settings.get("inactivityHours")).doubleValue();
        boolean inactive=!"AWAY".equals(ctx.state.get("scene")) && !ctx.night() && ctx.millis()-since>=hours*3600000;
        event(ctx,"INACTIVITY",Map.of(),inactive,"白天连续 "+hours+" 小时无活动","人体传感器未检测到活动");
        long light=care.number(care.field(db.environment(),"LIGHT_LEVEL"),"lightLevel");
        boolean recent=active>0 && ctx.millis()-active<ctx.setting("nightLightOffMinutes")*60000L;
        var devices=care.outputList(db.devices());
        var occupied=new HashSet<Object>();
        var mainLights=new HashMap<Object,Object>();
        for(var device:devices) {
            if(!Boolean.TRUE.equals(device.get("online"))) continue;
            Object room=device.get("roomId"), id=device.get("id");
            String name=device.get("name").toString();
            if("PRESENCE".equals(device.get("type")) && System.currentTimeMillis()-ctx.stamp("presenceReport:"+id)<120000
                && Boolean.TRUE.equals(care.decode(device.get("stateJson").toString()).get("presence"))) occupied.add(room);
            if(isLight(ctx,device)) {
                String role=role(ctx,device);
                if("MAIN".equals(role)) mainLights.put(room,id);
                else if("AUTO".equals(role)) mainLights.putIfAbsent(room,id);
            }
        }
        for(var device:devices) {
            if(!isLight(ctx,device) || !Boolean.TRUE.equals(device.get("online"))) continue;
            long id=care.number(device.get("id"),"id");
            boolean manual=ctx.stamp("lightUntil:"+id)>ctx.millis();
            if(manual || db.outstanding(id)>0 || "MANUAL".equals(role(ctx,device))) continue;
            long level=ctx.roomLight(care.number(device.get("roomId"),"roomId"),light);
            var state=care.decode(device.get("stateJson").toString());
            boolean on=Boolean.TRUE.equals(state.get("power"));
            String key="night:"+id;
            if("NIGHT".equals(role(ctx,device)) && !"AWAY".equals(ctx.state.get("scene")) && ctx.night() && recent && level<=ctx.setting("nightLightLevel")) {
                int brightness=ctx.setting("nightLightBrightness");
                if(!(state.get("brightness") instanceof Number current) || current.doubleValue()!=brightness)
                    care.submit(id,Map.of("capability","brightness","value",brightness));
                if(!on) care.submit(id,Map.of("capability","power","value",true));
                if(ctx.state.put(key,true)==null)
                    event(ctx,"NIGHT_LIGHT",device,true,"夜间照明触发","夜间光线较暗，检测到活动");
            } else if(ctx.state.containsKey(key)) {
                if(!recent || !ctx.night() || "AWAY".equals(ctx.state.get("scene"))) {
                    if(on) care.submit(id,Map.of("capability","power","value",false));
                    ctx.state.remove(key);
                    event(ctx,"NIGHT_LIGHT",device,false,"","");
                }
            } else {
                Object room=device.get("roomId");
                if(!on && !ctx.night() && !"SLEEP".equals(ctx.state.get("scene")) && !"AWAY".equals(ctx.state.get("scene"))
                    && occupied.contains(room) && device.get("id").equals(mainLights.get(room)) && level<=ctx.setting("nightLightLevel"))
                    care.submit(id,Map.of("capability","power","value",true));
                long empty=occupied.contains(room)?0:ctx.stamp("empty:"+room);
                if(on && empty>0 && ctx.millis()-Math.max(empty,ctx.stamp("switched:"+id))>=ctx.setting("vacancyOffMinutes")*60000L)
                    care.submit(id,Map.of("capability","power","value",false));
            }
        }
    }
}
