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

    private void event(Context ctx,String type,Map<String,Object> device,boolean active,String message,String reason) {
        String key=type+":"+device.getOrDefault("id",0);
        var existing=runtime.sql.query("SELECT alert_json FROM alerts WHERE event_key=?",
            (rs,index)->care.decode(rs.getString(1)),key);
        String at=ctx.now.toString();
        if(!active) {
            if(!existing.isEmpty()) {
                var alert=existing.getFirst();
                alert.put("resolvedAt",at);
                runtime.sql.update("UPDATE alerts SET event_key=NULL,alert_json=? WHERE event_key=?",care.encode(alert),key);
            }
            return;
        }
        if(existing.isEmpty()) {
            String level=switch(type) { case "GAS" -> "URGENT"; case "NIGHT_LIGHT" -> "INFO"; default -> "WARN"; };
            var alert=new HashMap<String,Object>();
            alert.put("type",type);
            alert.put("level",level);
            alert.put("message",message);
            alert.put("reason",reason);
            alert.put("firstAt",at);
            alert.put("lastAt",at);
            alert.put("count",1);
            alert.put("readBy",List.of());
            if(!device.isEmpty()) {
                alert.put("deviceId",device.get("id"));
                alert.put("deviceName",device.get("name"));
                alert.put("roomId",device.get("roomId"));
                alert.put("roomName",care.field(db.room(care.number(device.get("roomId"),"roomId")),"NAME"));
            }
            runtime.sql.update("INSERT INTO alerts(event_key,alert_json) VALUES(?,?)",key,care.encode(alert));
        } else {
            var alert=existing.getFirst();
            alert.put("lastAt",at);
            alert.put("count",care.number(alert.get("count"),"count")+1);
            alert.put("message",message);
            runtime.sql.update("UPDATE alerts SET alert_json=? WHERE event_key=?",care.encode(alert),key);
        }
    }

    private boolean visible(Map<String,Object> alert,Authentication user) {
        boolean admin=user.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_CHILD"));
        return !(admin?"NIGHT_LIGHT":"DEVICE_OFFLINE").equals(alert.get("type"));
    }

    List<Map<String,Object>> alerts(Authentication user,String status) {
        var rows=runtime.sql.query("SELECT id,alert_json FROM alerts ORDER BY id DESC",(rs,index)->{
            var alert=care.decode(rs.getString(2));
            alert.put("id",rs.getLong(1));
            boolean read=((List<?>)alert.remove("readBy")).contains(user.getName());
            alert.put("status",alert.containsKey("resolvedAt")?"RESOLVED":read?"READ":"OPEN");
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
    public void read(long id,Authentication user) {
        var rows=runtime.sql.query("SELECT alert_json FROM alerts WHERE id=? FOR UPDATE",(rs,index)->care.decode(rs.getString(1)),id);
        if(rows.isEmpty() || !visible(rows.getFirst(),user)) throw new ApiException(HttpStatus.NOT_FOUND,"提醒不存在");
        var alert=rows.getFirst();
        var readers=new HashSet<Object>((List<?>)alert.get("readBy"));
        readers.add(user.getName());
        alert.put("readBy",readers);
        runtime.sql.update("UPDATE alerts SET alert_json=? WHERE id=?",care.encode(alert),id);
    }

    void offline(Context ctx,Map<String,Object> device) {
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
            ctx.state.remove((present?"empty:":"present:")+room);
            ctx.state.putIfAbsent((present?"present:":"empty:")+room,ctx.millis());
            ctx.state.putIfAbsent("monitorStart",ctx.millis());
            if(level>0) {
                ctx.state.put("activity",ctx.millis());
                if("AWAY".equals(ctx.state.get("scene"))) ctx.state.remove("scene");
                event(ctx,"INACTIVITY",Map.of(),false,"","");
            }
        }
        db.setState(id,care.encode(state));
    }

    static boolean hallway(String name) { return name.contains("走廊") || name.contains("小夜灯"); }

    void manualLight(Context ctx,Map<String,Object> device) {
        Object id=device.get("id");
        ctx.state.put("switched:"+id,ctx.millis());
        if(hallway(device.get("name").toString())) {
            ctx.state.put("lightUntil:"+id,ctx.millis()+ctx.setting("takeoverMinutes")*60000L);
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
        boolean inactive=!ctx.night() && ctx.millis()-since>=hours*3600000;
        event(ctx,"INACTIVITY",Map.of(),inactive,"白天连续 "+hours+" 小时无活动","人体传感器未检测到活动");
        long light=care.number(care.field(db.environment(),"LIGHT_LEVEL"),"lightLevel");
        boolean recent=active>0 && ctx.millis()-active<ctx.setting("nightLightOffMinutes")*60000L;
        for(var device:care.outputList(db.devices())) {
            if(!"LIGHT".equals(device.get("type")) || !Boolean.TRUE.equals(device.get("online"))) continue;
            long id=care.number(device.get("id"),"id");
            if(ctx.stamp("lightUntil:"+id)>ctx.millis() || db.outstanding(id)>0) continue;
            var state=care.decode(device.get("stateJson").toString());
            boolean on=Boolean.TRUE.equals(state.get("power"));
            String key="night:"+id;
            if(hallway(device.get("name").toString()) && ctx.night() && recent && light<=ctx.setting("nightLightLevel")) {
                int brightness=ctx.setting("nightLightBrightness");
                if(!(state.get("brightness") instanceof Number current) || current.doubleValue()!=brightness)
                    care.submit(id,Map.of("capability","brightness","value",brightness));
                if(!on) care.submit(id,Map.of("capability","power","value",true));
                if(ctx.state.put(key,true)==null)
                    event(ctx,"NIGHT_LIGHT",device,true,"夜间照明触发","夜间光线较暗，检测到活动");
            } else if(ctx.state.containsKey(key)) {
                if(!recent || !ctx.night()) {
                    if(on) care.submit(id,Map.of("capability","power","value",false));
                    ctx.state.remove(key);
                    event(ctx,"NIGHT_LIGHT",device,false,"","");
                }
            } else {
                long empty=ctx.stamp("empty:"+device.get("roomId"));
                if(on && empty>0 && ctx.millis()-Math.max(empty,ctx.stamp("switched:"+id))>=ctx.setting("vacancyOffMinutes")*60000L)
                    care.submit(id,Map.of("capability","power","value",false));
            }
        }
    }
}
