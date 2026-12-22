package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

@Component
public class SeedData implements CommandLineRunner {
    @Value("${app.compact-fixture:false}") private boolean compactFixture;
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
    @Value("${home.role:ELDER}") private String ownerRole;
    @Value("${home.owner:}") private String owner;
    @Value("${home.hash:}") private String ownerHash;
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
        if(owner.isEmpty()) {
            user("elder","老人","ELDER",familyId,elderPassword);
            user("child","子女","CHILD",familyId,childPassword);
        } else {
            if(db.user(owner)==null) db.addUser(Map.of("username",owner,"displayName",owner,"role",ownerRole,"familyId",familyId,"passwordHash",ownerHash));
            jdbc.update("UPDATE users SET password_hash=? WHERE role='SIMULATOR'",passwordEncoder.encode(simulatorPassword));
        }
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
        if (!values.containsAll(List.of("DRY","FAN"))) {
            for(String option:List.of("DRY","FAN")) if(!values.contains(option)) values.add(option);
            var updated = new HashMap<Object,Object>(mode);
            updated.put("values",values);
            caps.put("mode",updated);
            db.updateCaps("AC",service.encode(caps));
        }
        // 仅首次加入模板时补齐原版演示卫浴，保留用户自行布置或删除的物品。
        if(db.furnitureType("TOILET")==null){
            furnitureType("TOILET","马桶","家具",40,70,null);
            for(var r:service.outputList(db.rooms())){
                if(!"卫浴".equals(r.get("name")) || service.number(r.get("width"),"width")!=200
                    || service.number(r.get("height"),"height")!=200)continue;
                long id=service.number(r.get("id"),"id");
                var layout=service.decode(db.layout(id));
                if(db.furniture(id).isEmpty() && layout.get("polygon")==null && !layout.containsKey("layoutVersion"))
                    place(id,"TOILET","马桶",30,10,null);
            }
        }
        if(!owner.isEmpty()) return;
        if(db.roomCount()==0 && !compactFixture) {
            zhangHome(familyId);
            seedPresence();
            return;
        }
        if(db.roomCount()==0) seedRooms(familyId);
        if(!compactFixture) seedPresence();
        if(jdbc.queryForObject("SELECT COUNT(*) FROM care_runtime",Integer.class)>0) return;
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
    private void seedPresence(){
        if(jdbc.queryForObject("SELECT COUNT(*) FROM demo_upgrades WHERE code='all_presence'",Integer.class)>0)return;
        for(var r:service.outputList(db.rooms())){
            String name=r.get("name").toString();
            if(!List.of("次卧","卫浴","厨房","阳台","走廊").contains(name))continue;
            long id=service.number(r.get("id"),"id");
            if(db.roomDevices(id).stream().anyMatch(d->"PRESENCE".equals(service.field(d,"TYPE"))))continue;
            int x=(int)service.number(r.get("width"),"width")-40;
            int y=(int)service.number(r.get("height"),"height")-40;
            if(x<0||y<0||service.decode(db.layout(id)).get("polygon")!=null)continue;
            place(id,"PRESENCE",name+"人体存在传感器",x,y,"{}");
        }
        jdbc.update("INSERT INTO demo_upgrades(code) VALUES('all_presence')");
    }

    private long room(long family,String name,int x,int y,int width,int height,int dx,int dy,boolean vertical) {
        var row=new HashMap<String,Object>(Map.of("name",name,"width",width,"height",height));
        db.addRoom(row);
        long id=((Number)row.get("id")).longValue();
        db.addFamilyRoom(family,id);
        comfort(id);
        int w=vertical?6:80,h=vertical?80:6;
        var door=Map.of("cx",dx,"cy",dy,"w",80,"h",12,"rotation",vertical?90:0,
            "x",Math.clamp(dx-w/2,0,width-w),"y",Math.clamp(dy-h/2,0,height-h),"width",w,"height",h);
        var walls=List.of(
            Map.of("x1",0,"y1",0,"x2",width,"y2",0),
            Map.of("x1",width,"y1",0,"x2",width,"y2",height),
            Map.of("x1",width,"y1",height,"x2",0,"y2",height),
            Map.of("x1",0,"y1",height,"x2",0,"y2",0));
        var windows=new ArrayList<Map<String,Integer>>();
        if(name.equals("主卧") || name.equals("客厅") || name.equals("次卧")) {
            int center=name.equals("主卧")?140:name.equals("客厅")?240:95;
            int top=name.equals("次卧")?height:0;
            windows.add(Map.of("cx",center,"cy",top,"w",140,"h",12,"x",center-70,"y",Math.max(0,top-6),"width",140,"height",6));
        }
        Map<String,Object> layout=Map.of("origin",Map.of("x",x,"y",y),"walls",walls,"doors",List.of(door),"windows",windows);
        LayoutValidator.validate(layout,id,width,height);
        db.saveLayout(id,service.encode(layout));
        return id;
    }

    private void place(long room,String type,String name,int x,int y,String state) {
        var template=db.furnitureType(type);
        var row=new HashMap<String,Object>(Map.of("roomId",room,"type",type,"name",name,"x",x,"y",y,"rotation",0,
            "width",service.field(template,"DEFAULT_WIDTH"),"height",service.field(template,"DEFAULT_HEIGHT")));
        if(state!=null) row.put("deviceId",add(room,type,name,state));
        db.addItem(row);
    }

    private void zhangHome(long family) {
        long bed=room(family,"主卧",0,0,400,300,340,300,false);
        long living=room(family,"客厅",600,200,500,400,0,150,true);
        long guest=room(family,"次卧",200,400,400,250,200,0,false);
        long hall=room(family,"走廊",200,300,400,100,300,0,false);
        long bath=room(family,"卫浴",0,300,200,200,200,50,true);
        long kitchen=room(family,"厨房",400,0,300,200,250,200,false);
        room(family,"阳台",1100,200,150,400,0,200,true);
        furnitureType("STOVE","燃气灶","家具",80,50,null);
        String ac=service.encode(Map.of("power",false,"mode","AUTO","fanSpeed","AUTO","targetTemperature",26));
        String light=service.encode(Map.of("power",false,"brightness",50,"colorTemperature",4000));
        String curtain=service.encode(Map.of("position",0));
        place(bed,"AC","主卧空调",295,10,ac);
        place(living,"AC","客厅空调",385,10,ac);
        place(bed,"SENSOR","主卧温湿度传感器",360,150,"{}");
        place(living,"SENSOR","客厅温湿度传感器",460,120,"{}");
        place(bed,"LIGHT","主卧顶灯",235,135,light);
        place(living,"LIGHT","客厅顶灯",240,180,light);
        place(bed,"LIGHT","床头灯",205,65,light);
        place(hall,"LIGHT","走廊小夜灯",190,35,light);
        place(guest,"LIGHT","次卧顶灯",195,100,light);
        place(bed,"CURTAIN","主卧窗帘",70,10,curtain);
        place(living,"CURTAIN","客厅窗帘",170,10,curtain);
        place(bed,"PRESENCE","主卧人体存在传感器",360,240,"{}");
        place(living,"PRESENCE","客厅人体存在传感器",25,220,"{}");
        place(kitchen,"GAS_ALARM","厨房燃气报警器",180,20,service.encode(Map.of("alarm",false)));
        place(bed,"BED","双人床",15,45,null);
        place(living,"SOFA","三人沙发",150,280,null);
        place(living,"TABLE","餐桌",125,60,null);
        place(guest,"WARDROBE","衣柜",230,180,null);
        place(kitchen,"STOVE","燃气灶",30,15,null);
        place(bath,"TOILET","马桶",30,10,null);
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
    private long add(long room,String type,String name,String state){
        Map<String,Object> row=new HashMap<>();row.put("roomId",room);row.put("type",type);row.put("name",name);row.put("online",true);row.put("stateJson",state);db.addDevice(row);
        return ((Number)row.get("id")).longValue();
    }
    private void type(String code,String capabilities){
        if(db.deviceType(code)==null)db.addDeviceType(Map.of("code",code,"capabilitiesJson",capabilities));
    }
    private void furnitureType(String code,String name,String category,int width,int height,String deviceType){
        if(db.furnitureType(code)!=null)return;
        Map<String,Object> row=new HashMap<>(Map.of("code",code,"name",name,"category",category,"defaultWidth",width,"defaultHeight",height));
        if("TOILET".equals(code))row.put("modelHeight",75);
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
