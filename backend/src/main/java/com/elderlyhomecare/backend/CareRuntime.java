package com.elderlyhomecare.backend;

import java.time.*;
import java.util.*;

import org.springframework.stereotype.Component;

@Component
class CareRuntime {
    final CareRepository repo;

    final CareService service;
    final Store db;
    static final Map<String,Object> DEFAULTS = new HashMap<>(Map.of(
        "nightStart","22:00","nightEnd","06:00","nightLightLevel",20,"nightLightBrightness",10,
        "nightLightOffMinutes",2,"vacancyOffMinutes",15,"inactivityHours",3,"humidityHigh",70,"takeoverMinutes",60));
    static final Map<String,List<Integer>> LIMITS = new HashMap<>(Map.of(
        "nightLightLevel",List.of(0,100),"nightLightBrightness",List.of(1,100),
        "nightLightOffMinutes",List.of(1,60),"vacancyOffMinutes",List.of(1,240),
        "humidityHigh",List.of(40,95),"takeoverMinutes",List.of(5,720)));
    static {
        DEFAULTS.putAll(Map.of("tempLow",16,"tempHigh",30,"humidityAlert",80,"lowMinutes",10,"highMinutes",10,"humidMinutes",10,"ineffectiveMinutes",30,"minChange",0.5,"pauseMinutes",5));
        for(String k:List.of("lowMinutes","highMinutes","humidMinutes","ineffectiveMinutes","pauseMinutes"))
            LIMITS.put(k,List.of(1,720));
        DEFAULTS.putAll(Map.of("extremeLow",8,"extremeHigh",36,"extremeMinutes",5,"failureLimit",3));
        LIMITS.put("extremeLow",List.of(-40,49));
        LIMITS.put("extremeHigh",List.of(-19,70));
        LIMITS.put("extremeMinutes",List.of(1,720));
        LIMITS.put("failureLimit",List.of(1,20));
        LIMITS.put("tempLow",List.of(-20,50));
        LIMITS.put("tempHigh",List.of(-20,50));
        LIMITS.put("humidityAlert",List.of(1,99));
    }

    CareRuntime(CareService service,Store db,CareRepository repo) {
        this.repo=repo;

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
        repo.initialize(service.encode(DEFAULTS));
    }

    Context load(boolean lock) {
        return repo.runtime(lock,
            (rs,index)->new Context(service.decode(rs.getString(1)),service.decode(rs.getString(2))));
    }

    class Context {
        final Map<String,Object> settings,state;
        Instant now;
        Context(Map<String,Object> settings,Map<String,Object> state) {
            DEFAULTS.forEach(settings::putIfAbsent);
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
            repo.saveState(service.encode(state));
        }

        void configure(Map<String,Object> patch) {
            patch.forEach((key,value)->{
                if(!DEFAULTS.containsKey(key)) throw new IllegalArgumentException("未知设置 "+key);
                if(key.equals("minChange")) {
                    if(!(value instanceof Number n) || !(n.doubleValue()>=0.1 && n.doubleValue()<=10))
                        throw new IllegalArgumentException("最小温差须为 0.1～10℃");
                } else if(key.equals("inactivityHours")) {
                    if(!(value instanceof Number n) || !(n.doubleValue()>=0.5 && n.doubleValue()<=24))
                        throw new IllegalArgumentException("inactivityHours 范围为 0.5～24");
                } else if(LIMITS.containsKey(key)) {
                    var range=LIMITS.get(key);
                    integer(value,key,range.getFirst(),range.getLast());
                } else time(value,key);
                settings.put(key,value);
            });
            if(setting("tempLow")>=setting("tempHigh")) throw new IllegalArgumentException("低温阈值须小于高温阈值");
            if(setting("extremeLow")>=setting("tempLow") || setting("extremeHigh")<=setting("tempHigh"))
                throw new IllegalArgumentException("极端温度阈值应在普通提醒范围之外");
            if(settings.get("nightStart").equals(settings.get("nightEnd"))) throw new IllegalArgumentException("nightEnd 不能与 nightStart 相同");
            repo.saveSettings(service.encode(settings));
        }

        long stamp(String key) { return ((Number)state.getOrDefault(key,0)).longValue(); }
        long roomLight(long room,long fallback) {
            return state.get("roomLightLevels") instanceof Map<?,?> lights && lights.get(String.valueOf(room)) instanceof Number light
                ? light.longValue() : fallback;
        }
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
        String season() { return String.valueOf(service.field(db.environment(),"SEASON")); }
        Map<String,Object> primary(long room,String type,List<Map<String,Object>> devices) {
            var options=devices.stream().filter(d->type.equals(d.get("type"))).toList();
            long preferred=stamp("primary:"+type+":"+room);
            return options.stream().filter(d->service.number(d.get("id"),"id")==preferred)
                .findFirst().orElse(options.isEmpty()?Map.of():options.getFirst());
        }
        Map<String,Object> comfort(long room) {
            var result=service.output(service.required(db.comfort(room),"舒适区间"));
            var ranges=new LinkedHashMap<String,Object>();
            boolean legacy=!state.containsKey("seasonal:"+room) &&
                (((Number)result.get("minTemperature")).doubleValue()!=22 || ((Number)result.get("maxTemperature")).doubleValue()!=26);
            for(String key:List.of("SPRING","SUMMER","AUTUMN","WINTER")){
                int min=key.equals("WINTER")?18:key.equals("SUMMER")?24:20;
                int max=key.equals("WINTER")?22:key.equals("SUMMER")?28:26;
                Object pair=state.getOrDefault("band:"+room+":"+key,legacy?
                    List.of(result.get("minTemperature"),result.get("maxTemperature")):List.of(min,max));
                ranges.put(key,pair);
            }
            var active=season();
            var band=(List<?>)ranges.getOrDefault(active,ranges.get("SPRING"));
            result.put("season",active);
            result.put("ranges",ranges);
            result.put("minTemperature",band.get(0));
            result.put("maxTemperature",band.get(1));
            result.put("manualOverride",manual(room));
            result.put("manualOverrideUntil",manual(room)?Instant.ofEpochMilli(stamp("until:"+room)).toString():null);
            return result;
        }
    }
}
