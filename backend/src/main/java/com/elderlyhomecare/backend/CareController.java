package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins={"http://localhost:5173","http://127.0.0.1:5173"})
public class CareController {
    private final Store db; private final CareService service; private final TemperatureAdviceService temperature;
    private final AutomationService automation;
    @org.springframework.beans.factory.annotation.Autowired private CareEvents events;

    private Map<String,Object> summary(Map<String,Object> row) {
        row.remove("layoutJson");
        if("PRESENCE".equals(row.get("type"))) {
            row.put("stateJson","{}");
            row.remove("updatedAt");
        }
        return row;
    }
    public CareController(Store db,CareService service,TemperatureAdviceService temperature,AutomationService automation) {this.automation=automation;this.db=db;this.service=service;this.temperature=temperature;}
    @GetMapping("/health") public Map<String,String> health(){return Map.of("status","UP");}
    @PutMapping("/devices/{id}")
    public void editDevice(@PathVariable long id,@RequestBody Map<String,Object> body) { automation.changeDevice(id,body); }
    @DeleteMapping("/devices/{id}")
    public void deleteDevice(@PathVariable long id) { automation.changeDevice(id,null); }
    @GetMapping("/session")
    public Map<String,String> session(org.springframework.security.core.Authentication user) {
        boolean admin = user.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_CHILD"));
        return Map.of("username", user.getName(), "role", admin ? "child" : "elder",
                      "displayName", admin ? "家庭管理员" : "老人");
    }

    @PostMapping(value="/simulator-session", headers="X-Requested-With=XMLHttpRequest")
    public void simulatorSession(org.springframework.security.core.Authentication user,
            jakarta.servlet.http.HttpServletRequest request, jakarta.servlet.http.HttpServletResponse response) {
        startSession(user,request,response);
    }

    @PostMapping(value="/session", headers="X-Requested-With=XMLHttpRequest")
    public Map<String,String> startSession(org.springframework.security.core.Authentication user,
            jakarta.servlet.http.HttpServletRequest request, jakarta.servlet.http.HttpServletResponse response) {
        if (request.getSession(false) != null) request.changeSessionId();
        var context = org.springframework.security.core.context.SecurityContextHolder.createEmptyContext();
        context.setAuthentication(user);
        new org.springframework.security.web.context.HttpSessionSecurityContextRepository().saveContext(context, request, response);
        return session(user);
    }

    @DeleteMapping(value="/session", headers="X-Requested-With=XMLHttpRequest")
    public void endSession(jakarta.servlet.http.HttpServletRequest request) {
        var session = request.getSession(false);
        if (session != null) session.invalidate();
        org.springframework.security.core.context.SecurityContextHolder.clearContext();
    }

    @GetMapping("/family") public Map<String,Object> family(){return service.output(service.required(db.firstFamily(),"家庭"));}
    @GetMapping("/users") public List<Map<String,Object>> users(){return service.outputList(db.users()).stream().filter(r->r.get("familyId")!=null).toList();}
    @GetMapping("/rooms") public List<Map<String,Object>> rooms(org.springframework.security.core.Authentication user){
        var result=service.outputList(db.rooms());
        if(!events.details(user)) result.forEach(this::summary);
        return result;
    }
    @PostMapping("/rooms") public Map<String,Object> room(@RequestBody Map<String,Object> body){return service.output(service.addRoom(body));}
    @GetMapping("/rooms/{id}") public Map<String,Object> room(org.springframework.security.core.Authentication user,@PathVariable long id){
        var result=service.output(service.required(db.room(id),"房间"));
        return events.details(user)?result:summary(result);
    }
    @GetMapping(value="/rooms/{id}/layout",produces=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> layout(@PathVariable long id){service.required(db.room(id),"房间");return ResponseEntity.ok(Optional.ofNullable(db.layout(id)).orElse("{}"));}
    @PutMapping(value="/rooms/{id}/layout",consumes=MediaType.APPLICATION_JSON_VALUE,produces=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> layout(@PathVariable long id,@RequestBody String json){return ResponseEntity.ok(service.saveLayout(id,json));}
    @GetMapping("/rooms/{id}/furniture") public List<Map<String,Object>> furniture(@PathVariable long id,@RequestParam(required=false) String type,@RequestParam(required=false) String category,@RequestParam(required=false) String keyword){
        service.required(db.room(id),"房间");
        return service.outputList(db.furniture(id).stream().filter(row->type==null||type.equalsIgnoreCase(String.valueOf(service.field(row,"TYPE"))))
            .filter(row->category==null||category.equalsIgnoreCase(String.valueOf(service.field(service.required(db.furnitureType(String.valueOf(service.field(row,"TYPE"))),"家具类型"),"CATEGORY"))))
            .filter(row->keyword==null||String.valueOf(service.field(row,"NAME")).toLowerCase().contains(keyword.toLowerCase())).toList());
    }
    @PostMapping("/rooms/{id}/furniture/import") public List<Map<String,Object>> importItems(@PathVariable long id,@RequestBody List<Map<String,Object>> rows){return service.outputList(service.importItems(id,rows));}
    @DeleteMapping("/furniture-types/{code}") public void removeTemplate(@PathVariable String code){service.removeTemplate(code);}
    @GetMapping("/furniture-types") public List<Map<String,Object>> furnitureTypes(){return service.outputList(db.furnitureTypes());}
    @PostMapping("/furniture-types") public Map<String,Object> addFurnitureType(@RequestBody Map<String,Object> body){return service.addFurnitureType(body);}
    @GetMapping(value="/rooms/{id}/furniture/export",produces=MediaType.APPLICATION_JSON_VALUE)
    public List<Map<String,Object>> exportItems(@PathVariable long id){service.required(db.room(id),"房间");return service.outputList(db.furniture(id));}
    @GetMapping(value="/rooms/{id}/furniture/export.csv",produces="text/csv;charset=UTF-8")
    public String exportCsv(@PathVariable long id){service.required(db.room(id),"房间");return FurnitureCsv.export(service.outputList(db.furniture(id)));}
    @PostMapping(value="/rooms/{id}/furniture/import.csv",consumes="text/csv")
    public List<Map<String,Object>> importCsv(@PathVariable long id,@RequestBody String csv){return service.outputList(service.importItems(id,FurnitureCsv.parse(csv)));}
    @PostMapping("/furniture") public Map<String,Object> addItem(@RequestBody Map<String,Object> body){return service.output(service.addItem(body));}
    @PutMapping("/furniture/{id}") public Map<String,Object> updateItem(@PathVariable long id,@RequestBody Map<String,Object> body){return service.output(service.updateItem(id,body));}
    @DeleteMapping("/rooms/{id}") public Map<String,Boolean> deleteRoom(@PathVariable long id){service.deleteRoom(id);return Map.of("deleted",true);}
    @DeleteMapping("/furniture/{id}") public Map<String,Boolean> deleteItem(@PathVariable long id){service.required(db.item(id),"家具");db.deleteItem(id);return Map.of("deleted",true);}
    @GetMapping("/devices") public List<Map<String,Object>> devices(org.springframework.security.core.Authentication user,@RequestParam(required=false) Long roomId){
        var result=service.outputList(roomId==null?db.devices():db.roomDevices(roomId));
        automation.annotateDevices(result);
        if(!events.details(user)) result.forEach(this::summary);
        return result;
    }
    @GetMapping("/device-types") public List<Map<String,Object>> deviceTypes(){return service.outputList(db.deviceTypes());}
    @PostMapping("/device-types") public Map<String,Object> addDeviceType(@RequestBody Map<String,Object> body){return service.addDeviceType(body);}
    @PostMapping("/devices") public Map<String,Object> addDevice(@RequestBody Map<String,Object> body){return service.addDevice(body);}
    @GetMapping("/devices/{id}") public Map<String,Object> device(org.springframework.security.core.Authentication user,@PathVariable long id){
        var result=service.output(service.required(db.device(id),"设备"));
        return events.details(user)?result:summary(result);
    }
    @GetMapping("/devices/{id}/capabilities") public Map<String,Object> capabilities(@PathVariable long id){
        Map<String,Object> d=service.required(db.device(id),"设备");String type=String.valueOf(service.field(d,"TYPE"));
        Map<String,Object> typeRow=service.required(db.deviceType(type),"设备类型");
        return service.decode(String.valueOf(service.field(typeRow,"CAPABILITIES_JSON")));
    }
    @PutMapping("/devices/{id}/online") public Map<String,Object> online(@PathVariable long id,@RequestBody Map<String,Object> body){
        service.required(db.device(id),"设备");if(!(body.get("online") instanceof Boolean b))throw new IllegalArgumentException("online 必须是布尔值");
        return automation.online(id,b);
    }
    @PostMapping("/devices/{id}/commands") public Map<String,Object> command(@PathVariable long id,@RequestBody Map<String,Object> body){return automation.command(id,body);}
    @GetMapping("/devices/{id}/commands") public List<Map<String,Object>> commands(@PathVariable long id){service.required(db.device(id),"设备");return service.outputList(db.commands(id));}
    @GetMapping("/devices/{id}/state-history") public List<Map<String,Object>> stateHistory(@PathVariable long id){service.required(db.device(id),"设备");return service.outputList(db.stateHistory(id));}
    @GetMapping("/logs/commands") public List<Map<String,Object>> commandLog(){return service.outputList(db.recentCommands());}
    @GetMapping("/logs/activities") public List<Map<String,Object>> activities(){return service.outputList(db.activities());}
    @GetMapping("/commands/{id}") public Map<String,Object> command(@PathVariable String id){return service.output(service.required(db.command(id),"命令"));}
    @GetMapping("/commands/pending") public List<Map<String,Object>> pending(){return service.outputList(db.pendingCommands());}
    @PostMapping("/commands/{id}/claim") public Map<String,Object> claim(@PathVariable String id){return service.output(service.claim(id));}
    @PostMapping("/commands/{id}/report") public Map<String,Object> report(@PathVariable String id,@RequestBody Map<String,Object> body){return service.output(service.report(id,body));}
    @PostMapping("/commands/{id}/timeout") public Map<String,Object> timeout(@PathVariable String id){service.required(db.command(id),"命令");db.timeout(id);return service.output(service.required(db.command(id),"命令"));}
    @PostMapping("/sensors/{id}/samples") public Map<String,Object> sample(@PathVariable long id,@RequestBody Map<String,Object> body){return automation.sample(id,body);}
    @GetMapping("/rooms/{id}/samples") public List<Map<String,Object>> samples(@PathVariable long id,@RequestParam(required=false) Long sensorId){service.required(db.room(id),"房间");return service.outputList(db.sensorSamples(id,sensorId==null?automation.sensorId(id):sensorId));}
    @GetMapping("/rooms/{id}/samples/latest") public Map<String,Object> latest(@PathVariable long id){service.required(db.room(id),"房间");return service.output(Optional.ofNullable(db.sensorSample(id,automation.sensorId(id))).orElse(Map.of()));}
    @GetMapping("/environment") public Map<String,Object> environment(){return automation.environment(null);}
    @PutMapping("/environment") public Map<String,Object> setEnvironment(@RequestBody Map<String,Object> body){return automation.environment(body);}
    @GetMapping("/rooms/{id}/comfort") public Map<String,Object> comfort(@PathVariable long id){return automation.comfort(id,null,false);}
    @PutMapping("/rooms/{id}/comfort") public Map<String,Object> setComfort(@PathVariable long id,@RequestBody Map<String,Object> body){return automation.comfort(id,body,false);}
    @PutMapping("/rooms/{id}/manual-override") public Map<String,Object> manual(@PathVariable long id,@RequestBody Map<String,Object> body){return automation.comfort(id,body,true);}
    @GetMapping("/rooms/{id}/temperature-advice") public Map<String,Object> advice(@PathVariable long id){return temperature.advise(id);}
}
