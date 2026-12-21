package com.elderlyhomecare.backend;

import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.elderlyhomecare.backend.CareRuntime.Context;

@Service
class SceneService {
    private final CareRuntime runtime;
    private final CareService care;
    private final Store db;
    private final TemperatureAdviceService climate;

    SceneService(CareRuntime runtime,TemperatureAdviceService climate) {
        this.runtime=runtime;
        this.climate=climate;
        care=runtime.service;
        db=runtime.db;
    }

    List<Map<String,Object>> list() {
        return runtime.repo.scenes((rs,index)->{
            var scene=care.decode(rs.getString(2));
            scene.put("id",rs.getLong(1));
            if("AWAY".equals(scene.get("code"))) normalizeAway(scene);
            return scene;
        });
    }

    private Map<String,Object> find(long id) {
        return list().stream().filter(row->row.get("id").equals(id)).findFirst()
            .orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"场景不存在"));
    }

    private void insert(Map<String,Object> scene) {
        runtime.repo.insertScene(scene.get("name"),care.encode(scene));
    }

    void seed() {
        if(!list().isEmpty()) return;
        var devices=care.outputList(db.devices());
        var rooms=care.outputList(db.rooms());
        if(rooms.isEmpty()) return;
        var home=new ArrayList<Map<String,Object>>();
        var away=new ArrayList<Map<String,Object>>();
        var sleep=new ArrayList<Map<String,Object>>();
        for(var device:devices) {
            Object id=device.get("id");
            String name=device.get("name").toString();
            String type=device.get("type").toString();
            if(type.equals("AC") || type.equals("LIGHT")) away.add(action(id,"power",false));
            if(type.equals("CURTAIN")) {
                away.add(action(id,"position",0));
                sleep.add(action(id,"position",0));
            }
            if(name.equals("客厅顶灯")) {
                home.add(action(id,"power",true));
                home.add(action(id,"brightness",70));
            }
            if(name.equals("客厅窗帘")) home.add(action(id,"position",100));
            if(type.equals("LIGHT") && !name.contains("走廊")) {
                if(name.equals("床头灯")) sleep.add(action(id,"brightness",10));
                sleep.add(action(id,"power",name.equals("床头灯")));
            }
            if(name.equals("主卧空调") || name.equals("客厅空调")) {
                var actions=name.equals("主卧空调")?sleep:home;
                actions.add(action(id,"mode","AUTO"));
                actions.add(Map.of("deviceId",id,"capability","targetTemperature","useTarget",true,"delaySeconds",0));
                actions.add(action(id,"power",true));
            }
        }
        devices.stream().filter(d->"床头灯".equals(d.get("name"))).findFirst().ifPresent(d->
            sleep.add(Map.of("deviceId",d.get("id"),"capability","power","value",false,"delaySeconds",30)));
        builtin("HOME","回家",Map.of("type","MANUAL"),home);
        builtin("AWAY","离家",Map.of("type","SENSOR","condition","NO_PRESENCE","scope","ALL","minutes",60),away);
        builtin("SLEEP","睡眠",Map.of("type","SCHEDULE","time","22:30"),sleep);
    }

    @Transactional
    public Map<String,Object> recommend(){
        var ctx=runtime.load(true);
        var before=list();
        var home=new ArrayList<Map<String,Object>>();
        var away=new ArrayList<Map<String,Object>>();
        var sleep=new ArrayList<Map<String,Object>>();
        for(var room:db.rooms()){
            long roomId=care.number(care.field(room,"ID"),"id");
            var devices=care.outputList(db.roomDevices(roomId));
            var primary=ctx.primary(roomId,"AC",devices);
            var lights=devices.stream().filter(d->CareEvents.isLight(ctx,d)).toList();
            var light=lights.stream().filter(d->"MAIN".equals(CareEvents.role(ctx,d))).findFirst()
                .or(()->lights.stream().filter(d->"AUTO".equals(CareEvents.role(ctx,d))).findFirst());
            for(var d:devices){
                Object id=d.get("id");
                switch(CareEvents.isLight(ctx,d)?"LIGHT":d.get("type").toString()){
                    case "AC" -> {
                        away.add(action(id,"power",false));
                        if(id.equals(primary.get("id"))){
                            for(var actions:List.of(home,sleep)){
                                actions.add(action(id,"mode","AUTO"));
                                actions.add(Map.of("deviceId",id,"capability","targetTemperature","useTarget",true,"delaySeconds",0));
                                actions.add(action(id,"power",true));
                            }
                        }
                    }
                    case "LIGHT" -> {
                        if("MANUAL".equals(CareEvents.role(ctx,d))) continue;
                        away.add(action(id,"power",false));
                        sleep.add(action(id,"power",false));
                        if(light.isPresent() && id.equals(light.get().get("id"))) home.add(action(id,"power",true));
                    }
                    case "CURTAIN" -> {
                        home.add(action(id,"position",100));
                        away.add(action(id,"position",0));
                        sleep.add(action(id,"position",0));
                    }
                }
            }
        }
        var added=new ArrayList<String>();
        for(String code:List.of("HOME","AWAY","SLEEP")){
            String name=Map.of("HOME","回家","AWAY","离家","SLEEP","睡眠").get(code);
            var actions=code.equals("HOME")?home:code.equals("AWAY")?away:sleep;
            if(actions.isEmpty() || before.stream().anyMatch(s->code.equals(s.get("code")) || name.equals(s.get("name")))) continue;
            if(actions.size()>30)throw new IllegalArgumentException(name+"的动作超过 30 条，请手动配置");
            Map<String,Object> trigger=switch(code){
                case "AWAY" -> Map.of("type","SENSOR","condition","NO_PRESENCE","scope","ALL","minutes",60);
                case "SLEEP" -> Map.of("type","SCHEDULE","time","22:30");
                default -> Map.of("type","MANUAL");
            };
            validate(Map.of("trigger",trigger,"code",code,"actions",actions));
            builtin(code,name,trigger,actions);
            added.add(name);
        }
        return Map.of("added",added);
    }

    private Map<String,Object> action(Object id,String key,Object value) {
        return Map.of("deviceId",id,"capability",key,"value",value,"delaySeconds",0);
    }

    private void builtin(String code,String name,Map<String,Object> trigger,List<Map<String,Object>> actions) {
        insert(Map.of("name",name,"code",code,"enabled",true,"builtin",true,"trigger",trigger,
            "actions",actions,"updatedAt",Instant.now().toString()));
    }

    @SuppressWarnings("unchecked")
    private Map<String,Object> object(Object value) {
        if(!(value instanceof Map)) throw new IllegalArgumentException("场景条件或动作格式错误");
        return (Map<String,Object>)value;
    }

    private void normalizeAway(Map<String,Object> scene) {
        var t=object(scene.get("trigger"));
        if(!"MANUAL".equals(t.get("type"))) scene.put("trigger",Map.of("type","SENSOR","condition","NO_PRESENCE",
            "scope","ALL","minutes","SENSOR".equals(t.get("type"))?t.getOrDefault("minutes",60):60));
    }

    private long vacantSince(Context ctx){
        var missing=new HashSet<Long>();
        for(var room:db.rooms())missing.add(care.number(care.field(room,"ID"),"id"));
        long since=0, now=System.currentTimeMillis();
        for(var d:care.outputList(db.devices())){
            if(!"PRESENCE".equals(d.get("type")))continue;
            Object id=d.get("id");
            long start=ctx.stamp("vacant:"+id);
            if(!Boolean.TRUE.equals(d.get("online")) || start==0 || now-ctx.stamp("presenceReport:"+id)>=30000)return 0;
            missing.remove(care.number(d.get("roomId"),"roomId"));
            since=Math.max(since,start);
        }
        return missing.isEmpty()?since:0;
    }

    private void validate(Map<String,Object> scene) {
        var trigger=object(scene.get("trigger"));
        switch(String.valueOf(trigger.get("type"))) {
            case "MANUAL" -> {}
            case "SCHEDULE" -> CareRuntime.time(trigger.get("time"),"time");
            case "SENSOR" -> {
                if("AWAY".equals(scene.get("code"))){
                    CareRuntime.integer(trigger.getOrDefault("minutes",60),"minutes",1,720);
                    break;
                }
                long room=care.number(trigger.get("roomId"),"roomId");
                care.required(db.room(room),"房间");
                if(db.roomDevices(room).stream().noneMatch(device->"PRESENCE".equals(care.field(device,"TYPE"))))
                    throw new IllegalArgumentException("房间没有人体存在传感器");
                if(!Set.of("PRESENCE","NO_PRESENCE").contains(String.valueOf(trigger.get("condition"))))
                    throw new IllegalArgumentException("人体触发条件无效");
                CareRuntime.integer(trigger.getOrDefault("minutes",0),"minutes",0,720);
            }
            default -> throw new IllegalArgumentException("场景触发类型无效");
        }
        if(!(scene.get("actions") instanceof List<?> actions) || actions.isEmpty() || actions.size()>30)
            throw new IllegalArgumentException("场景须包含 1～30 条动作");
        for(Object raw:actions) {
            var action=object(raw);
            var device=care.required(db.device(care.number(action.get("deviceId"),"deviceId")),"设备");
            String key=care.name(action.get("capability"),"capability");
            boolean dynamic=CareRuntime.bool(action.getOrDefault("useTarget",false),"useTarget");
            if(dynamic && !("AC".equals(care.field(device,"TYPE")) && "targetTemperature".equals(key)))
                throw new IllegalArgumentException("动态目标仅适用于空调目标温度");
            care.validateCommand(device,key,dynamic?22:action.get("value"));
            CareRuntime.integer(action.getOrDefault("delaySeconds",0),"delaySeconds",0,3600);
        }
    }

    @Transactional
    public Map<String,Object> save(Long id,Map<String,Object> body,boolean toggle) {
        var ctx=runtime.load(true);
        Map<String,Object> scene=id==null?new HashMap<>():find(id);
        if(!toggle) {
            String name=care.name(body.get("name"),"name");
            if(name.length()>30 || list().stream().anyMatch(row->!row.get("id").equals(id) && name.equalsIgnoreCase(row.get("name").toString())))
                throw new IllegalArgumentException("场景名称须唯一且不超过30字");
            scene.put("name",name);
            if(body.containsKey("quick")) scene.put("quick",CareRuntime.bool(body.get("quick"),"quick"));
            scene.put("trigger",body.get("trigger"));
            scene.put("actions",body.get("actions"));
            if("AWAY".equals(scene.get("code")))normalizeAway(scene);
            validate(scene);
        }
        scene.put("enabled",CareRuntime.bool(toggle?body.get("enabled"):body.getOrDefault("enabled",scene.getOrDefault("enabled",true)),"enabled"));
        scene.put("updatedAt",ctx.now.toString());
        if(id==null) {
            scene.put("builtin",false);
            String code="CUSTOM-"+UUID.randomUUID();
            scene.put("code",code);
            insert(scene);
            return list().stream().filter(row->code.equals(row.get("code"))).findFirst().orElseThrow();
        }
        runtime.repo.updateScene(scene.get("name"),care.encode(scene),id);
        ctx.state.remove("edge:"+id);
        ctx.save();
        return scene;
    }

    @Transactional
    public void delete(long id) {
        runtime.load(true);
        if(Boolean.TRUE.equals(find(id).get("builtin"))) throw new IllegalArgumentException("预置场景不能删除，可以停用");
        runtime.repo.deleteScene(id);
    }

    private List<Map<String,Object>> executions(CareRepository.ExecutionQuery filter,Object... args) {
        return runtime.repo.executions(filter,
            (rs,index)->care.decode(rs.getString(1)),args);
    }

    void checkDeviceRemoval(long id) {
        for(var scene:list()) {
            if(references(scene.get("actions"),id))
                throw new ApiException(HttpStatus.CONFLICT,"请先从场景「"+scene.get("name")+"」移除该设备");
        }
        for(var run:executions(CareRepository.ExecutionQuery.RUNNING)) {
            if(references(run.get("steps"),id))
                throw new ApiException(HttpStatus.CONFLICT,"请等待场景「"+run.get("sceneName")+"」执行完毕");
        }
    }

    private boolean references(Object steps,long id) {
        return steps instanceof List<?> list && list.stream().anyMatch(step ->
            step instanceof Map<?,?> action && String.valueOf(action.get("deviceId")).equals(String.valueOf(id)));
    }

    List<Map<String,Object>> history(long id) {
        return executions(CareRepository.ExecutionQuery.RECENT,id);
    }

    Map<String,Object> execution(String id) {
        return executions(CareRepository.ExecutionQuery.BY_ID,id).stream().findFirst()
            .orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"执行记录不存在"));
    }

    @Transactional
    public Map<String,String> check(long id) {
        var ctx=runtime.load(false);
        var scene=find(id);
        var t=object(scene.get("trigger"));
        String warning="";
        if("SCHEDULE".equals(t.get("type"))) {
            if(!ctx.local().toLocalTime().withSecond(0).withNano(0).equals(CareRuntime.time(t.get("time"),"time")))
                warning="当前不是设定的执行时间";
        } else if("SENSOR".equals(t.get("type"))) {
            boolean away="AWAY".equals(scene.get("code"));
            String room=String.valueOf(t.get("roomId"));
            long since=away?vacantSince(ctx):ctx.stamp(("PRESENCE".equals(t.get("condition"))?"present:":"empty:")+room);
            if(since==0 || ctx.millis()-since<care.number(t.getOrDefault("minutes",0),"minutes")*60000)
                warning=away?"尚未确认全屋连续无人，请确认家中无人":"传感器条件或持续时长尚未满足";
        }
        return Map.of("warning",warning);
    }

    @Transactional
    public Map<String,Object> execute(long id,String user) {
        var ctx=runtime.load(true);
        var result=start(find(id),ctx,"MANUAL",user);
        ctx.save();
        return result;
    }

    private Map<String,Object> start(Map<String,Object> scene,Context ctx,String trigger,String user) {
        if(!Boolean.TRUE.equals(scene.get("enabled"))) throw new ApiException(HttpStatus.CONFLICT,"场景已停用");
        var active=executions(CareRepository.ExecutionQuery.ACTIVE_SCENE,scene.get("id"));
        if(!active.isEmpty()) return active.getFirst();
        if(Boolean.TRUE.equals(scene.get("builtin"))) {
            if("AWAY".equals(ctx.state.get("scene")) && !"AWAY".equals(scene.get("code")))
                ctx.state.put("activity",ctx.millis());
            ctx.state.put("scene",scene.get("code"));
            ctx.state.put("sceneAt",ctx.millis());
        }
        var steps=new ArrayList<Map<String,Object>>();
        long due=System.currentTimeMillis();
        for(Object raw:(List<?>)scene.get("actions")) {
            var step=new LinkedHashMap<>(object(raw));
            due+=care.number(step.getOrDefault("delaySeconds",0),"delaySeconds")*1000;
            if("SLEEP".equals(scene.get("code")) && "brightness".equals(step.get("capability"))
                && Habits.preference(ctx,step.get("deviceId")) instanceof Number brightness)
                step.put("value",brightness.intValue());
            step.put("dueAt",due);
            step.put("index",steps.size());
            step.put("status","WAITING");
            var device=db.device(care.number(step.get("deviceId"),"deviceId"));
            if(device!=null) {
                step.put("deviceName",care.field(device,"NAME"));
                step.put("roomName",care.field(db.room(care.number(care.field(device,"ROOM_ID"),"roomId")),"NAME"));
            }
            steps.add(step);
        }
        String id="X-"+UUID.randomUUID();
        Map<String,Object> result=new LinkedHashMap<>(Map.of("executionId",id,"sceneId",scene.get("id"),
            "sceneName",scene.get("name"),"status","RUNNING","trigger",trigger,"triggeredBy",user,
            "startedAt",ctx.now.toString(),"steps",steps,"summary","正在执行"));
        runtime.repo.insertExecution(id,scene.get("id"),care.encode(result));
        advance(result,ctx);
        return result;
    }

    private void skip(Map<String,Object> step,String status,String reason) {
        step.put("status",status);
        step.put("reason",reason);
    }

    private void dispatch(Map<String,Object> step,Context ctx) {
        long id=care.number(step.get("deviceId"),"deviceId");
        var device=db.device(id);
        if(device==null) { skip(step,"SKIPPED","设备已删除"); return; }
        if(!Boolean.TRUE.equals(care.field(device,"ONLINE"))) { skip(step,"REJECTED","设备离线"); return; }
        long room=care.number(care.field(device,"ROOM_ID"),"roomId");
        if(("AC".equals(care.field(device,"TYPE")) && ctx.manual(room)) || ctx.stamp("lightUntil:"+id)>ctx.millis()) {
            skip(step,"SKIPPED","手动接管中");
            return;
        }
        if(Boolean.TRUE.equals(step.get("useTarget"))) step.put("value",climate.evaluate(room,ctx,false).get("targetTemperature"));
        try {
            care.validateCommand(device,step.get("capability").toString(),step.get("value"));
        } catch(IllegalArgumentException | ApiException ex) {
            skip(step,"REJECTED",ex.getMessage());
            return;
        }
        var command=care.submit(id,step);
        step.put("requestId",care.field(command,"REQUEST_ID"));
        step.put("status","PENDING");
    }

    private void advance(Map<String,Object> result,Context ctx) {
        var steps=(List<?>)result.get("steps");
        int success=0;
        var failures=new ArrayList<String>();
        for(Object raw:steps) {
            var step=object(raw);
            if("WAITING".equals(step.get("status")) && System.currentTimeMillis()>=care.number(step.get("dueAt"),"dueAt"))
                dispatch(step,ctx);
            if(Set.of("PENDING","DISPATCHED").contains(step.get("status"))) {
                var command=care.output(db.command(step.get("requestId").toString()));
                step.put("status",command.get("status"));
                step.put("actualValue",command.get("actualValue"));
                String fallback="FAILED".equals(command.get("status"))?"设备执行失败":"";
                step.put("reason",Objects.requireNonNullElse(command.get("errorMessage"),fallback));
            }
            switch(step.get("status").toString()) {
                case "WAITING","PENDING","DISPATCHED" -> {}
                case "SUCCESS" -> success++;
                default -> failures.add(step.get("deviceName")+"（"+Objects.requireNonNullElse(step.get("reason"),step.get("status"))+"）");
            }
        }
        boolean running=success+failures.size()<steps.size();
        if(!running) {
            result.put("status",failures.isEmpty()?"SUCCESS":success==0?"FAILED":"PARTIAL");
            result.put("finishedAt",ctx.now.toString());
            result.put("summary","共 "+steps.size()+" 条动作，成功 "+success+" 条 "+String.join("、",failures));
        }
        runtime.repo.updateExecution(running,care.encode(result),result.get("executionId"));
    }

    void tick(Context ctx) {
        for(var result:executions(CareRepository.ExecutionQuery.RUNNING)) advance(result,ctx);
        var now=ctx.local();
        long previous=ctx.stamp("checked");
        ctx.state.put("checked",ctx.millis());
        for(var scene:list()) {
            if(!Boolean.TRUE.equals(scene.get("enabled"))) continue;
            if("AWAY".equals(ctx.state.get("scene")) && "SLEEP".equals(scene.get("code"))) continue;
            var trigger=object(scene.get("trigger"));
            String type=trigger.get("type").toString();
            String key="edge:"+scene.get("id");
            if(type.equals("SCHEDULE")) {
                var due=now.with(CareRuntime.time(trigger.get("time"),"time"));
                if(due.isAfter(now)) due=due.minusDays(1);
                long at=due.toInstant().toEpochMilli();
                if((previous==0?ctx.millis()-at<60000:previous<at) && ctx.stamp(key)<at) {
                    start(scene,ctx,type,"system");
                    ctx.state.put(key,at);
                }
            } else if(type.equals("SENSOR")) {
                String room=String.valueOf(trigger.get("roomId"));
                boolean present="PRESENCE".equals(trigger.get("condition"));
                long since="AWAY".equals(scene.get("code"))?vacantSince(ctx):ctx.stamp((present?"present:":"empty:")+room);
                boolean match=since>0 && ctx.millis()-since>=care.number(trigger.getOrDefault("minutes",0),"minutes")*60000;
                if(match && !Boolean.TRUE.equals(ctx.state.get(key))) start(scene,ctx,type,"system");
                ctx.state.put(key,match);
            }
        }
    }
}
