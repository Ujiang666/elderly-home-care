package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.elderlyhomecare.backend.CareRuntime.Context;

@Service
@Transactional
class AutomationService {
    private final CareRuntime runtime;
    private final Store db;
    private final CareService care;
    private final TemperatureAdviceService climate;
    private final SceneService scenes;
    private final CareEvents events;
    @org.springframework.beans.factory.annotation.Value("${home.primary:true}") private boolean demoHome=true;
    private volatile boolean ready;
    @org.springframework.beans.factory.annotation.Autowired private StateUpdates updates;

    AutomationService(CareRuntime runtime,TemperatureAdviceService climate,SceneService scenes,CareEvents events) {
        this.runtime=runtime;
        this.climate=climate;
        this.scenes=scenes;
        this.events=events;
        db=runtime.db;
        care=runtime.service;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void initialize() {
        runtime.initialize();
        if(demoHome) {
            var ctx=runtime.load(true);
            // Migrate the original demo roles once. Renames no longer change automation.
            if(ctx.state.putIfAbsent("lightRolesInitialized",true)==null) {
                for(var d:care.outputList(db.devices())) if("LIGHT".equals(d.get("type"))) {
                    String name=d.get("name").toString();
                    if(name.contains("走廊") || name.contains("小夜灯")) ctx.state.put("lightRole:"+d.get("id"),"NIGHT");
                    else if(name.contains("床头")) ctx.state.put("lightRole:"+d.get("id"),"AUX");
                }
                ctx.save();
            }
            scenes.seed();
        }
        ready=true;
    }

    @Scheduled(fixedDelay=1000,initialDelay=2000)
    public void tick() {
        if(!ready) return;
        var ctx=runtime.load(true);
        checkHeartbeats(ctx,System.currentTimeMillis());
        evaluate(ctx);
    }

    private void evaluate(Context ctx) {
        if("SLEEP".equals(ctx.state.get("scene")) && !ctx.night() && ctx.millis()-ctx.stamp("sceneAt")>3600000)
            ctx.state.remove("scene");
        for(var room:db.rooms()) {
            long id=care.number(care.field(room,"ID"),"id");
            if(ctx.state.containsKey("until:"+id) && !ctx.manual(id)) {
                ctx.state.put("expired:"+id,ctx.stamp("until:"+id));
                ctx.takeover(id,0);
            }
        }
        scenes.tick(ctx);
        events.lighting(ctx);
        for(var room:db.rooms()) {
            long id=care.number(care.field(room,"ID"),"id");
            var sample=db.latestSample(id);
            if(sample!=null) {
                var advice=climate.evaluate(id,ctx,true);
                events.climate(ctx,id,advice,care.number(advice.get("sampleId"),"id"));
            }
        }
        ctx.save();
    }

    public void changeDevice(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        var device=care.output(care.required(db.lockDevice(id),"设备"));
        long oldRoom=care.number(device.get("roomId"),"roomId");
        long room=body==null?oldRoom:care.number(body.getOrDefault("roomId",oldRoom),"roomId");
        String name=body==null?null:care.name(body.get("name"),"name");
        if(body==null || oldRoom!=room) {
            scenes.checkDeviceRemoval(id);
            if(db.outstanding(id)>0)
                throw new ApiException(org.springframework.http.HttpStatus.CONFLICT,"请等待设备指令执行完毕");
            if(body!=null) care.required(db.room(room),"房间");
            events.detach(ctx,device);
            runtime.repo.unlinkDevice(id);
            ctx.save();
        }
        if(body!=null) {
            db.editDevice(id,name,room);
            runtime.repo.renameDevice(name,id);
            return;
        }
        runtime.repo.deleteSamples(id);
        runtime.repo.deleteHistory(id);
        runtime.repo.deleteOrder(id);
        runtime.repo.deleteAttempts(id);
        runtime.repo.deleteCommands(id);
        db.deleteDevice(id);
    }

    public Map<String,Object> settings(Map<String,Object> body) {
        var ctx=runtime.load(true);
        ctx.configure(body);
        evaluate(ctx);
        return ctx.settings;
    }

    public Map<String,Object> environment(Map<String,Object> body) {
        var ctx=runtime.load(body!=null);
        var env=body==null?care.output(db.environment()):care.setEnvironment(body);
        if(body!=null) {
            var lights=new LinkedHashMap<String,Integer>();
            if(!(body.getOrDefault("roomLightLevels",Map.of()) instanceof Map<?,?> supplied))
                throw new IllegalArgumentException("房间光照应按房间编号提供");
            for(var entry:supplied.entrySet()) {
                long id=care.number(entry.getKey(),"roomId");
                if(db.room(id)!=null) lights.put(String.valueOf(id),CareRuntime.integer(entry.getValue(),"光照",0,100));
            }
            ctx.state.put("roomLightLevels",lights);
            ctx.sync(body);
            evaluate(ctx);
        }
        env.put("roomLightLevels",ctx.state.getOrDefault("roomLightLevels",Map.of()));
        env.put("simTime",ctx.now.toString());
        return env;
    }

    public Map<String,Object> sample(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        ctx.sync(body);
        var sample=care.output(care.sample(id,body));
        updates.changed();
        evaluate(ctx);
        return sample;
    }

    public Map<String,Object> sensor(long id,Map<String,Object> body,boolean gas) {
        var ctx=runtime.load(true);
        ctx.sync(body);
        events.sensor(ctx,care.output(care.required(db.lockDevice(id),"传感器")),body,gas);
        updates.changed();
        evaluate(ctx);
        return care.output(db.device(id));
    }

    // Heartbeats always use real time, not the adjustable simulation clock.
    void checkHeartbeats(Context ctx,long now) {
        for(var device:care.outputList(db.devices())) {
            long id=care.number(device.get("id"),"id");
            if(!Boolean.TRUE.equals(device.get("online"))) continue;
            String key="heartbeat:"+id;
            ctx.state.putIfAbsent(key,now);
            if(now-ctx.stamp(key)>=30000) changeOnline(ctx,id,false);
        }
    }

    public void heartbeat(List<Long> ids) {
        var ctx=runtime.load(true);
        var live=new HashSet<>(ids);
        long now=System.currentTimeMillis();
        for(var device:care.outputList(db.devices())) {
            long id=care.number(device.get("id"),"id");
            if(!live.contains(id)) continue;
            if(!Boolean.TRUE.equals(device.get("online"))) changeOnline(ctx,id,true);
            ctx.state.put("heartbeat:"+id,now);
        }
        ctx.save();
    }

    public Map<String,Object> online(long id,boolean online) {
        var ctx=runtime.load(true);
        care.required(db.device(id),"设备");
        var device=changeOnline(ctx,id,online);
        ctx.save();
        return device;
    }

    private Map<String,Object> changeOnline(Context ctx,long id,boolean online) {
        db.setOnline(id,online);
        if(online) ctx.state.put("heartbeat:"+id,System.currentTimeMillis());
        var device=care.output(db.device(id));
        events.offline(ctx,device);
        updates.changed();
        return device;
    }

    public Map<String,Object> command(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        var command=care.output(care.submit(id,body));
        var auth=org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        if(auth!=null && auth.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_ELDER"))
            && Set.of("targetTemperature","brightness").contains(command.get("capability")) && ctx.local().getHour()>=20) {
            runtime.repo.recordManual(command.get("requestId"),id,ctx.millis());
        }
        var device=care.output(db.device(id));
        int minutes=ctx.setting("takeoverMinutes");
        if("AC".equals(device.get("type"))) {
            long room=care.number(device.get("roomId"),"roomId");
            ctx.state.remove("expired:"+room);
            var primary=ctx.primary(room,"AC",care.outputList(db.roomDevices(room)));
            if(!ctx.manual(room) && device.get("id").equals(primary.get("id"))) ctx.takeover(room,minutes);
        }
        if(CareEvents.isLight(ctx,device)) events.manualLight(ctx,device);
        ctx.save();
        return command;
    }

    private boolean supportsLighting(Map<String,Object> device) {
        if("LIGHT".equals(device.get("type"))) return true;
        try {
            care.validateCommand(device,"power",true);
            care.validateCommand(device,"brightness",1);
            care.validateCommand(device,"brightness",100);
            return true;
        } catch(IllegalArgumentException unsupported) {
            return false;
        }
    }

    public Map<String,String> lightingRoles(Map<String,String> patch) {
        var ctx=runtime.load(patch!=null);
        var out=new LinkedHashMap<String,String>();
        var mains=new HashSet<Object>();
        for(var d:care.outputList(db.devices())) if(supportsLighting(d)) {
            String id=d.get("id").toString();
            String role=CareEvents.role(ctx,d);
            if(patch!=null && patch.containsKey(id)) {
                String next=patch.get(id);
                if(next==null || !Set.of("AUTO","MAIN","AUX","NIGHT","MANUAL").contains(next))
                    throw new IllegalArgumentException("灯具用途无效");
                if(!next.equals(role)) {
                    long until=ctx.stamp("lightUntil:"+id);
                    events.manualLight(ctx,d);
                    if(until>ctx.millis()) ctx.state.put("lightUntil:"+id,until);
                    else ctx.state.remove("lightUntil:"+id);
                    ctx.state.put("lightRole:"+id,next);
                    role=next;
                }
            }
            if("MAIN".equals(role) && !mains.add(d.get("roomId"))) throw new IllegalArgumentException("每个房间只能指定一盏主灯");
            out.put(id,role);
        }
        if(patch!=null){
            if(!out.keySet().containsAll(patch.keySet())) throw new IllegalArgumentException("灯具不存在");
            ctx.save();
        }
        return out;
    }

    public void annotateDevices(List<Map<String,Object>> devices){
        var ctx=runtime.load(false);
        for(var d:devices) {
            long room=care.number(d.get("roomId"),"roomId");
            if("AC".equals(d.get("type"))) {
                var units=devices.stream().filter(x->d.get("roomId").equals(x.get("roomId"))).toList();
                d.put("primaryAc",d.get("id").equals(ctx.primary(room,"AC",units).get("id")));
            } else if("SENSOR".equals(d.get("type"))) {
                var reading=db.sensorSample(room,care.number(d.get("id"),"id"));
                if(reading!=null) d.put("stateJson",care.encode(Map.of("temperature",care.field(reading,"TEMPERATURE"),"humidity",care.field(reading,"HUMIDITY"))));
            }
        }
    }
    public long sensorId(long room) {
        var d=runtime.load(false).primary(room,"SENSOR",care.outputList(db.roomDevices(room)));
        return d.isEmpty()?0:care.number(d.get("id"),"id");
    }

    public Map<String,Object> comfort(long id,Map<String,Object> body,boolean override) {
        var ctx=runtime.load(body!=null);
        if(body!=null) {
            if(override) {
                boolean manual=CareRuntime.bool(body.get("manualOverride"),"manualOverride");
                int minutes=CareRuntime.integer(body.getOrDefault("minutes",ctx.setting("takeoverMinutes")),"minutes",5,720);
                ctx.state.remove("expired:"+id);
                ctx.takeover(id,manual?minutes:0);
            } else if(body.containsKey("acDeviceId") || body.containsKey("sensorId")) {
                var devices=care.outputList(db.roomDevices(id));
                for(String type:List.of("AC","SENSOR")) {
                    String field=type.equals("AC")?"acDeviceId":"sensorId";
                    if(!body.containsKey(field)) continue;
                    long selected=care.number(body.get(field),field);
                    if(devices.stream().noneMatch(d->type.equals(d.get("type")) && care.number(d.get("id"),"id")==selected))
                        throw new IllegalArgumentException("请选择本房间内的同类设备");
                    ctx.state.put("primary:"+type+":"+id,selected);
                    if(type.equals("SENSOR")) for(String k:List.of("TEMP_LOW","TEMP_HIGH","TEMP_EXTREME","HUMID_HIGH"))
                        ctx.state.remove("since:"+k+":"+id+":rule");
                    ctx.state.remove("performance:"+id);
                }
            } else {
                String season=String.valueOf(body.getOrDefault("season",ctx.season()));
                var ranges=(Map<?,?>)ctx.comfort(id).get("ranges");
                if(!ranges.containsKey(season)) throw new IllegalArgumentException("请选择有效季节");
                var saved=care.setComfort(id,body);
                ranges.forEach((k,v)->ctx.state.putIfAbsent("band:"+id+":"+k,v));
                ctx.state.put("seasonal:"+id,true);
                ctx.state.put("band:"+id+":"+season,List.of(saved.get("minTemperature"),saved.get("maxTemperature")));
            }
            climate.evaluate(id,ctx,true);
            ctx.save();
        }
        return ctx.comfort(id);
    }
}
