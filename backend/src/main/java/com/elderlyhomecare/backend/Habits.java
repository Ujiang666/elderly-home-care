package com.elderlyhomecare.backend;

import com.elderlyhomecare.backend.CareRuntime.Context;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;


@org.springframework.stereotype.Service
@Transactional
class Habits {
    private final CareRuntime runtime;
    private final SceneService scenes;
    private final CareService care;
    private final Store db;
    private static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");

    Habits(CareRuntime runtime,SceneService scenes,CareService care,Store db) {
        this.runtime=runtime;
        this.scenes=scenes;
        this.care=care;
        this.db=db;
    }

    static Object preference(Context ctx,Object id) {
        return ctx.state.getOrDefault("habitDemo:"+id,ctx.state.get("habit:"+id));
    }

    record Reading(long time,double value) {
        public String label() {
            return Instant.ofEpochMilli(time).atZone(ZONE).format(DateTimeFormatter.ofPattern("MM月dd日 HH:mm"));
        }
    }
    record Suggestion(long id,String name,boolean temperature,boolean demo,double value,
                      boolean accepted,List<Map<String,Object>> evidence) {}

    // Only target devices already used by the household's sleep scene.
    private Map<Long,String> targets(Context ctx) {
        var targets=new LinkedHashMap<Long,String>();
        for(var scene:scenes.list()) {
            if(!"SLEEP".equals(scene.get("code")) || !Boolean.TRUE.equals(scene.get("enabled"))) continue;
            for(Object raw:(List<?>)scene.get("actions")) {
                var action=(Map<?,?>)raw;
                String key=String.valueOf(action.get("capability"));
                long id=((Number)action.get("deviceId")).longValue();
                if("brightness".equals(key)) targets.put(id,key);
                if("targetTemperature".equals(key) && Boolean.TRUE.equals(action.get("useTarget"))) {
                    var device=db.device(id);
                    if(device==null) continue;
                    long room=care.number(care.field(device,"ROOM_ID"),"room");
                    var ac=ctx.primary(room,"AC",care.outputList(db.roomDevices(room)));
                    if(String.valueOf(id).equals(String.valueOf(ac.get("id")))) targets.put(id,key);
                }
            }
        }
        return targets;
    }

    private List<Suggestion> analyze(Context ctx) {
        long start=ctx.local().toLocalDate().minusDays(6).atStartOfDay(ZONE).toInstant().toEpochMilli();
        var out=new ArrayList<Suggestion>();
        for(var entry:targets(ctx).entrySet()) {
            long id=entry.getKey();
            var device=db.device(id);
            if(device==null) continue;
            String name=String.valueOf(care.field(device,"NAME"));
            boolean temp="targetTemperature".equals(entry.getValue());
            for(boolean demo:new boolean[]{false,true}) {
                String prefix=demo?"habitDemo:":"habit:";
                if(ctx.stamp(prefix+"ignore:"+id)>ctx.millis()) continue;
                if(ctx.state.get(prefix+id) instanceof Number pref) {
                    out.add(new Suggestion(id,name,temp,demo,pref.doubleValue(),true,List.of()));
                    continue;
                }
                var rows=runtime.repo.readings(demo,id,entry.getValue(),start,ctx.millis(),
                    (rs,n)->new Reading(rs.getLong(1),rs.getDouble(2)));
                var daily=new TreeMap<LocalDate,Reading>();
                for(var row:rows) {
                    var at=Instant.ofEpochMilli(row.time()).atZone(ZONE);
                    if(at.getHour()>=20) daily.put(at.toLocalDate(),row);
                }
                List<Reading> best=List.of();
                double value=0;
                for(var candidate:daily.values()) {
                    var matches=daily.values().stream().filter(r->Math.abs(r.value()-candidate.value())<=(temp?0.5:5)).toList();
                    if(matches.size()>=best.size()) { best=matches; value=candidate.value(); }
                }
                if(best.size()<3) continue;
                var proof=best.stream().map(r->Map.<String,Object>of("time",r.label(),"value",r.value())).toList();
                out.add(new Suggestion(id,name,temp,demo,value,false,proof));
            }
        }
        return out;
    }

    public List<Suggestion> list(){ return analyze(runtime.load(false)); }

    public List<Suggestion> decide(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        boolean demo=Boolean.TRUE.equals(body.get("demo"));
        String prefix=demo?"habitDemo:":"habit:";
        var item=analyze(ctx).stream().filter(s->s.id()==id && s.demo()==demo).findFirst()
            .orElseThrow(()->new IllegalArgumentException("建议已变化，请刷新"));
        String action=String.valueOf(body.get("action"));
        if("accept".equals(action) && !item.accepted() && body.get("value") instanceof Number n && n.doubleValue()==item.value()) {
            care.validateCommand(db.device(id),item.temperature()?"targetTemperature":"brightness",item.value());
            ctx.state.put(prefix+id,item.value());
        } else if(("ignore".equals(action) && !item.accepted()) || ("revoke".equals(action) && item.accepted())) {
            ctx.state.remove(prefix+id);
            ctx.state.put(prefix+"ignore:"+id,ctx.millis()+Duration.ofDays(7).toMillis());
        } else throw new IllegalArgumentException("建议已变化，请刷新");
        ctx.save();
        return analyze(ctx);
    }

    public Map<String,Object> simulate(Map<String,Object> body) {
        var ctx=runtime.load(true);
        var mode=String.valueOf(body.get("mode"));
        if(!Set.of("generate","clear").contains(mode)) throw new IllegalArgumentException("操作无效");
        runtime.repo.clearDemo();
        ctx.state.keySet().removeIf(k->k.startsWith("habitDemo:"));
        int count=0;
        if("generate".equals(mode)) {
            for(var entry:targets(ctx).entrySet()) {
                double value=entry.getValue().equals("brightness")?15:22;
                for(int i=1;i<=3;i++) {
                    long at=ctx.local().toLocalDate().minusDays(i).atTime(21,15+i*5).atZone(ZONE).toInstant().toEpochMilli();
                    runtime.repo.insertDemo(UUID.randomUUID().toString(),entry.getKey(),at,value);
                    count++;
                }
            }
        }
        ctx.save();
        return Map.of("count",count,"suggestions",analyze(ctx).stream().filter(Suggestion::demo).count());
    }
}
