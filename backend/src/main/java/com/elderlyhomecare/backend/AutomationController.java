package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class AutomationController {
    private final AutomationService automation;
    private final CareRuntime runtime;
    private final CareEvents events;
    private final SceneService scenes;

    AutomationController(AutomationService automation,CareRuntime runtime,CareEvents events,SceneService scenes) {
        this.automation=automation;
        this.runtime=runtime;
        this.events=events;
        this.scenes=scenes;
    }

    @PostMapping("/sensors/{id}/presence")
    Map<String,Object> presence(@PathVariable long id,@RequestBody Map<String,Object> body) {
        return automation.sensor(id,body,false);
    }

    @PostMapping("/sensors/{id}/gas")
    Map<String,Object> gas(@PathVariable long id,@RequestBody Map<String,Object> body) {
        return automation.sensor(id,body,true);
    }

    @GetMapping("/care-settings")
    Map<String,Object> settings() { return runtime.load(false).settings; }

    @PutMapping("/care-settings")
    Map<String,Object> configure(@RequestBody Map<String,Object> body) { return automation.settings(body); }

    @PostMapping("/heartbeat")
    void heartbeat(@RequestBody List<Long> ids) { automation.heartbeat(ids); }

    @GetMapping("/notifications")
    Map<String,Boolean> notifications() { return Map.of("muted",events.muted()); }

    @PutMapping("/notifications")
    void notifications(@RequestBody Map<String,Object> body) {
        events.mute(CareRuntime.bool(body.get("muted"),"muted"));
    }

    @GetMapping("/lighting-roles")
    Map<String,String> roles(){return automation.lightingRoles(null);}
    @PutMapping("/lighting-roles")
    Map<String,String> roles(@RequestBody Map<String,String> body){return automation.lightingRoles(body);}
    @PostMapping("/scenes/recommend")
    Map<String,Object> recommend(){return scenes.recommend();}

    @GetMapping("/privacy")
    Map<String,Object> privacy(Authentication user) { return events.privacy(user.getName()); }

    @PutMapping("/privacy")
    Map<String,Object> privacy(Authentication user,@RequestBody Map<String,Object> body) {
        return events.share(user,String.valueOf(body.getOrDefault("username","child")),CareRuntime.bool(body.get("granted"),"granted"));
    }

    @PutMapping("/alerts/{id}/false-positive")
    void markFalse(@PathVariable long id,Authentication user) { events.markFalse(id,user); }

    @DeleteMapping("/alerts/{id}/false-positive")
    void undoFalse(@PathVariable long id, Authentication user){ events.undoFalse(id,user); }

    @GetMapping("/alerts")
    List<Map<String,Object>> alerts(Authentication user,@RequestParam(defaultValue="all") String status) {
        return events.alerts(user,status);
    }

    @PutMapping("/alerts/{id}/read")
    Map<String,Object> read(@PathVariable long id,Authentication user) {
        events.read(id,user);
        return Map.of("id",id);
    }

    @GetMapping("/scenes")
    List<Map<String,Object>> scenes() { return scenes.list(); }

    @PostMapping("/scenes")
    Map<String,Object> create(@RequestBody Map<String,Object> body) { return scenes.save(null,body,false); }

    @PutMapping("/scenes/{id}")
    Map<String,Object> edit(@PathVariable long id,@RequestBody Map<String,Object> body) {
        return scenes.save(id,body,false);
    }

    @PutMapping("/scenes/{id}/enabled")
    Map<String,Object> enable(@PathVariable long id,@RequestBody Map<String,Object> body) {
        return scenes.save(id,body,true);
    }

    @DeleteMapping("/scenes/{id}")
    Map<String,Object> delete(@PathVariable long id) {
        scenes.delete(id);
        return Map.of("id",id);
    }

    @GetMapping("/scenes/{id}/check")
    Map<String,String> check(@PathVariable long id) { return scenes.check(id); }

    @PostMapping("/scenes/{id}/execute")
    Map<String,Object> execute(@PathVariable long id,Authentication user) { return scenes.execute(id,user.getName()); }

    @GetMapping("/scene-executions/{id}")
    Map<String,Object> execution(@PathVariable String id) { return scenes.execution(id); }

    @GetMapping("/scenes/{id}/executions")
    List<Map<String,Object>> history(@PathVariable long id) { return scenes.history(id); }
}
