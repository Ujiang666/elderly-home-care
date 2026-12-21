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
    private volatile boolean ready;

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
        scenes.seed();
        ready=true;
    }

    @Scheduled(fixedDelay=1000,initialDelay=2000)
    public void tick() {
        if(!ready) return;
        evaluate(runtime.load(true));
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
            if(db.latestSample(id)!=null) climate.evaluate(id,ctx,true);
        }
        ctx.save();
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
            ctx.sync(body);
            evaluate(ctx);
        }
        env.put("simTime",ctx.now.toString());
        return env;
    }

    public Map<String,Object> sample(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        ctx.sync(body);
        var sample=care.output(care.sample(id,body));
        evaluate(ctx);
        return sample;
    }

    public Map<String,Object> sensor(long id,Map<String,Object> body,boolean gas) {
        var ctx=runtime.load(true);
        ctx.sync(body);
        events.sensor(ctx,care.output(care.required(db.lockDevice(id),"传感器")),body,gas);
        evaluate(ctx);
        return care.output(db.device(id));
    }

    public Map<String,Object> online(long id,boolean online) {
        var ctx=runtime.load(true);
        care.required(db.device(id),"设备");
        db.setOnline(id,online);
        var device=care.output(db.device(id));
        events.offline(ctx,device);
        return device;
    }

    public Map<String,Object> command(long id,Map<String,Object> body) {
        var ctx=runtime.load(true);
        var command=care.output(care.submit(id,body));
        var device=care.output(db.device(id));
        int minutes=ctx.setting("takeoverMinutes");
        if("AC".equals(device.get("type"))) {
            long room=care.number(device.get("roomId"),"roomId");
            ctx.state.remove("expired:"+room);
            ctx.takeover(room,minutes);
        }
        if("LIGHT".equals(device.get("type"))) events.manualLight(ctx,device);
        ctx.save();
        return command;
    }

    public Map<String,Object> comfort(long id,Map<String,Object> body,boolean override) {
        var ctx=runtime.load(body!=null);
        if(body!=null) {
            if(override) {
                boolean manual=CareRuntime.bool(body.get("manualOverride"),"manualOverride");
                int minutes=CareRuntime.integer(body.getOrDefault("minutes",ctx.setting("takeoverMinutes")),"minutes",5,720);
                ctx.state.remove("expired:"+id);
                ctx.takeover(id,manual?minutes:0);
            } else care.setComfort(id,body);
            climate.evaluate(id,ctx,true);
            ctx.save();
        }
        return ctx.comfort(id);
    }
}
