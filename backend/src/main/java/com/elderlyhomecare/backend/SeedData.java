package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

@Component
public class SeedData implements CommandLineRunner {
    private final CareService service;
    private final Store db;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;

    private void ensureDimensions(String table) {
        var columns = jdbc.queryForRowSet("SELECT * FROM " + table + " WHERE 1=0").getMetaData().getColumnNames();
        for (String column : List.of("model_height", "elevation")) {
            if (Arrays.stream(columns).noneMatch(column::equalsIgnoreCase)) {
                jdbc.execute("ALTER TABLE " + table + " ADD COLUMN " + column + " INT NULL");
            }
        }
    }
    private final PasswordEncoder passwordEncoder;
    private final String elderPassword,childPassword,simulatorPassword;
    public SeedData(org.springframework.jdbc.core.JdbcTemplate jdbc,Store db,CareService service,PasswordEncoder passwordEncoder,
        @Value("${app.auth.elder-password}") String elderPassword,
        @Value("${app.auth.child-password}") String childPassword,
        @Value("${app.auth.simulator-password}") String simulatorPassword){
        this.jdbc = jdbc;
        this.service=service;this.db=db;this.passwordEncoder=passwordEncoder;
        this.elderPassword=elderPassword;this.childPassword=childPassword;this.simulatorPassword=simulatorPassword;
    }
    @org.springframework.transaction.annotation.Transactional
    @Override public void run(String... args){
        ensureDimensions("furniture_types");
        ensureDimensions("furniture");
        for(String requestId:db.commandsWithoutOrder())db.addCommandOrder(requestId);
        long familyId=family();
        user("elder","老人","ELDER",familyId,elderPassword);
        user("child","子女","CHILD",familyId,childPassword);
        user("simulator","设备模拟器","SIMULATOR",null,simulatorPassword);
        type("AC","{\"power\":{\"type\":\"boolean\",\"writable\":true},\"targetTemperature\":{\"type\":\"number\",\"min\":16,\"max\":30,\"unit\":\"℃\",\"writable\":true},\"mode\":{\"type\":\"enum\",\"values\":[\"COOL\",\"HEAT\",\"AUTO\"],\"writable\":true}}");
        type("LIGHT","{\"power\":{\"type\":\"boolean\",\"writable\":true},\"brightness\":{\"type\":\"number\",\"min\":0,\"max\":100,\"unit\":\"%\",\"writable\":true}}");
        type("CURTAIN","{\"position\":{\"type\":\"number\",\"min\":0,\"max\":100,\"unit\":\"%\",\"writable\":true}}");
        type("SENSOR","{\"temperature\":{\"type\":\"number\",\"unit\":\"℃\",\"writable\":false},\"humidity\":{\"type\":\"number\",\"unit\":\"%\",\"writable\":false}}");
        furnitureType("BED","床","家具",180,200,null);
        furnitureType("SOFA","沙发","家具",200,90,null);
        furnitureType("TABLE","桌子","家具",120,80,null);
        furnitureType("WARDROBE","衣柜","家具",160,60,null);
        furnitureType("AC","空调","设备",90,30,"AC");
        furnitureType("LIGHT","灯","设备",30,30,"LIGHT");
        furnitureType("CURTAIN","窗帘","设备",140,20,"CURTAIN");
        furnitureType("SENSOR","温湿度传感器","设备",20,20,"SENSOR");
        if(db.environment()==null)db.addEnvironment(Map.of("outdoorTemperature",20,"season","SPRING","lightLevel",50));
        for(Map<String,Object> room:db.rooms()){
            long roomId=((Number)room.getOrDefault("ID",room.get("id"))).longValue();
            if(db.roomFamilyLinks(roomId)==0)db.addFamilyRoom(familyId,roomId);
            comfort(roomId);
        }
        addCapability("AC","fanSpeed",Map.of("type","enum","values",List.of("AUTO","LOW","MEDIUM","HIGH"),"writable",true),"AUTO");
        addCapability("LIGHT","colorTemperature",Map.of("type","number","min",2700,"max",6500,"unit","K","writable",true),4000);
        type("PRESENCE","{\"presence\":{\"type\":\"boolean\",\"writable\":false},\"activityLevel\":{\"type\":\"number\",\"min\":0,\"max\":3,\"writable\":false}}");
        type("GAS_ALARM","{\"alarm\":{\"type\":\"boolean\",\"writable\":false},\"selfTest\":{\"type\":\"boolean\",\"writable\":true}}");
        furnitureType("PRESENCE","人体存在传感器","设备",20,20,"PRESENCE");
        furnitureType("GAS_ALARM","燃气报警器","设备",20,20,"GAS_ALARM");
        var caps = service.decode(String.valueOf(service.field(db.deviceType("AC"),"CAPABILITIES_JSON")));
        var mode = (Map<?,?>) caps.get("mode");
        var values = new ArrayList<Object>((List<?>) mode.get("values"));
        if (!values.contains("DRY")) {
            values.add("DRY");
            var updated = new HashMap<Object,Object>(mode);
            updated.put("values",values);
            caps.put("mode",updated);
            db.updateCaps("AC",service.encode(caps));
        }
        if(db.roomCount()==0) seedRooms(familyId);
        for(var room:service.outputList(db.rooms())) {
            long id = service.number(room.get("id"),"id");
            String name = room.get("name").toString();
            if(!List.of("主卧","客厅").contains(name)) continue;
            var devices = service.outputList(db.roomDevices(id));
            if(devices.stream().noneMatch(d -> "PRESENCE".equals(d.get("type"))))
                add(id,"PRESENCE",name+"人体存在传感器","{}");
            if(name.equals("客厅") && devices.stream().noneMatch(d -> "GAS_ALARM".equals(d.get("type"))))
                add(id,"GAS_ALARM","厨房燃气报警器","{\"alarm\":false}");
        }
    }
    private void seedRooms(long familyId) {
        Map<String,Object> bedroom=new HashMap<>(Map.of("name","主卧","width",800,"height",600));db.addRoom(bedroom);
        Map<String,Object> living=new HashMap<>(Map.of("name","客厅","width",1000,"height",700));db.addRoom(living);
        long b=((Number)bedroom.get("id")).longValue(),l=((Number)living.get("id")).longValue();
        db.addFamilyRoom(familyId,b);db.addFamilyRoom(familyId,l);
        comfort(b);comfort(l);
        add(b,"AC","主卧空调","{\"power\":false,\"targetTemperature\":26,\"mode\":\"AUTO\",\"fanSpeed\":\"AUTO\"}");
        add(l,"AC","客厅空调","{\"power\":false,\"targetTemperature\":26,\"mode\":\"AUTO\",\"fanSpeed\":\"AUTO\"}");
        add(b,"SENSOR","主卧温湿度传感器","{}");add(l,"SENSOR","客厅温湿度传感器","{}");
        add(b,"LIGHT","主卧顶灯","{\"power\":false,\"brightness\":50,\"colorTemperature\":4000}");
        add(l,"LIGHT","客厅顶灯","{\"power\":false,\"brightness\":50,\"colorTemperature\":4000}");
        add(b,"LIGHT","床头灯","{\"power\":false,\"brightness\":30,\"colorTemperature\":4000}");
        add(l,"LIGHT","走廊灯","{\"power\":false,\"brightness\":50,\"colorTemperature\":4000}");
        add(l,"LIGHT","餐厅灯","{\"power\":false,\"brightness\":50,\"colorTemperature\":4000}");
        add(b,"CURTAIN","主卧窗帘","{\"position\":0}");
        add(l,"CURTAIN","客厅窗帘","{\"position\":0}");
        add(l,"CURTAIN","阳台窗帘","{\"position\":0}");
        add(l,"LIGHT","厨房灯","{\"power\":false,\"brightness\":50,\"colorTemperature\":4000}");
    }
    private void addCapability(String type,String key,Map<String,Object> descriptor,Object initial) {
        var caps=service.decode(String.valueOf(service.field(db.deviceType(type),"CAPABILITIES_JSON")));
        if(caps.putIfAbsent(key,descriptor)==null) db.updateCaps(type,service.encode(caps));
        for(var device:db.devices()){
            if(!type.equals(service.field(device,"TYPE")))continue;
            var state=service.decode(String.valueOf(service.field(device,"STATE_JSON")));
            if(state.putIfAbsent(key,initial)==null)
                db.setState(((Number)service.field(device,"ID")).longValue(),service.encode(state));
        }
    }
    private void add(long room,String type,String name,String state){
        Map<String,Object> row=new HashMap<>();row.put("roomId",room);row.put("type",type);row.put("name",name);row.put("online",true);row.put("stateJson",state);db.addDevice(row);
    }
    private void type(String code,String capabilities){
        if(db.deviceType(code)==null)db.addDeviceType(Map.of("code",code,"capabilitiesJson",capabilities));
    }
    private void furnitureType(String code,String name,String category,int width,int height,String deviceType){
        if(db.furnitureType(code)!=null)return;
        Map<String,Object> row=new HashMap<>(Map.of("code",code,"name",name,"category",category,"defaultWidth",width,"defaultHeight",height));
        row.put("deviceType",deviceType);db.addFurnitureType(row);
    }
    private void comfort(long roomId){
        if(db.comfort(roomId)==null)db.addComfort(Map.of("roomId",roomId,"minTemperature",22,"maxTemperature",26,"manualOverride",false));
    }
    private long family(){
        Map<String,Object> family=db.firstFamily();
        if(family==null){family=new HashMap<>(Map.of("name","独居老人之家"));db.addFamily(family);}
        return ((Number)family.getOrDefault("ID",family.get("id"))).longValue();
    }
    private void user(String username,String displayName,String role,Long familyId,String password){
        if(db.user(username)!=null)return;
        Map<String,Object> row=new HashMap<>();row.put("familyId",familyId);row.put("username",username);
        row.put("displayName",displayName);row.put("role",role);row.put("passwordHash",passwordEncoder.encode(password));
        db.addUser(row);
    }
}
