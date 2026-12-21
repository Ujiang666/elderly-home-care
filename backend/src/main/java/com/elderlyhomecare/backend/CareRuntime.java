package com.elderlyhomecare.backend;

import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class CareRuntime {
    final JdbcTemplate sql;
    final CareService service;
    final Store db;
    static final Map<String,Object> DEFAULTS = Map.of(
        "nightStart","22:00","nightEnd","06:00","nightLightLevel",20,"nightLightBrightness",10,
        "nightLightOffMinutes",2,"vacancyOffMinutes",15,"inactivityHours",3,"humidityHigh",70,"takeoverMinutes",60);
    static final Map<String,List<Integer>> LIMITS = Map.of(
        "nightLightLevel",List.of(0,100),"nightLightBrightness",List.of(1,100),
        "nightLightOffMinutes",List.of(1,60),"vacancyOffMinutes",List.of(1,240),
        "humidityHigh",List.of(40,95),"takeoverMinutes",List.of(5,720));

    CareRuntime(JdbcTemplate sql,CareService service,Store db) {
        this.sql=sql;
        this.service=service;
        this.db=db;
    }

    static LocalTime time(Object value,String key) {
        if (!(value instanceof String s) || !s.matches("([01][0-9]|2[0-3]):[0-5][0-9]"))
            throw new IllegalArgumentException(key+" 须为 HH:mm");
        return LocalTime.parse(s);
    }

    static int integer(Object value,String key,int min,int max) {
        if (!(value instanceof Number n) || n.doubleValue()!=n.intValue() || n.doubleValue()<min || n.doubleValue()>max)
            throw new IllegalArgumentException(key+" 须为 "+min+"～"+max+" 的整数");
        return n.intValue();
    }

    static boolean bool(Object value,String key) {
        if (!(value instanceof Boolean b)) throw new IllegalArgumentException(key+" 须为布尔值");
        return b;
    }

    void initialize() {
        if(sql.queryForObject("SELECT COUNT(*) FROM care_runtime",Integer.class)==0)
            sql.update("INSERT INTO care_runtime VALUES(1,?,?)",service.encode(DEFAULTS),"{}");
    }

    Context load(boolean lock) {
        return sql.queryForObject("SELECT settings_json,state_json FROM care_runtime WHERE id=1"+(lock?" FOR UPDATE":""),
            (rs,index)->new Context(service.decode(rs.getString(1)),service.decode(rs.getString(2))));
    }

    class Context {
        final Map<String,Object> settings,state;
        Instant now;
        Context(Map<String,Object> settings,Map<String,Object> state) {
            this.settings=settings;
            this.state=state;
            now=Instant.now().plusMillis(stamp("offset"));
        }

        void sync(Map<String,Object> body) {
            if(body.get("simTime")==null) return;
            try {
                now=OffsetDateTime.parse(body.get("simTime").toString()).toInstant();
            } catch(DateTimeException ex) {
                throw new IllegalArgumentException("simTime 须为带时区的时间");
            }
            state.put("offset",now.toEpochMilli()-System.currentTimeMillis());
        }

        void save() {
            sql.update("UPDATE care_runtime SET state_json=? WHERE id=1",service.encode(state));
        }

        void configure(Map<String,Object> patch) {
            patch.forEach((key,value)->{
                if(!DEFAULTS.containsKey(key)) throw new IllegalArgumentException("未知设置 "+key);
                if(key.equals("inactivityHours")) {
                    if(!(value instanceof Number n) || !(n.doubleValue()>=0.5 && n.doubleValue()<=24))
                        throw new IllegalArgumentException("inactivityHours 范围为 0.5～24");
                } else if(LIMITS.containsKey(key)) {
                    var range=LIMITS.get(key);
                    integer(value,key,range.getFirst(),range.getLast());
                } else time(value,key);
                settings.put(key,value);
            });
            if(settings.get("nightStart").equals(settings.get("nightEnd"))) throw new IllegalArgumentException("nightEnd 不能与 nightStart 相同");
            sql.update("UPDATE care_runtime SET settings_json=? WHERE id=1",service.encode(settings));
        }

        long stamp(String key) { return ((Number)state.getOrDefault(key,0)).longValue(); }
        int setting(String key) { return ((Number)settings.get(key)).intValue(); }
        long millis() { return now.toEpochMilli(); }
        ZonedDateTime local() { return now.atZone(ZoneId.of("Asia/Shanghai")); }
        boolean night() {
            var start=time(settings.get("nightStart"),"nightStart");
            var end=time(settings.get("nightEnd"),"nightEnd");
            var current=local().toLocalTime();
            return start.isBefore(end) ? !current.isBefore(start) && current.isBefore(end)
                : !current.isBefore(start) || current.isBefore(end);
        }
        boolean manual(long room) { return stamp("until:"+room)>millis(); }
        void takeover(long room,int minutes) {
            if(minutes==0) state.remove("until:"+room);
            else state.put("until:"+room,millis()+minutes*60000L);
            service.setManualOverride(room,Map.of("manualOverride",minutes>0));
        }
        Map<String,Object> comfort(long room) {
            var result=service.output(service.required(db.comfort(room),"舒适区间"));
            result.put("manualOverride",manual(room));
            result.put("manualOverrideUntil",manual(room)?Instant.ofEpochMilli(stamp("until:"+room)).toString():null);
            return result;
        }
    }
}
