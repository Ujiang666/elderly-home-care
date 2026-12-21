package com.elderlyhomecare.backend;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@Service
public class CareService {
    @org.springframework.beans.factory.annotation.Autowired private StateUpdates updates;
    private final Store db;
    @Value("${app.commands.timeout-seconds:10}") private int timeoutSeconds;
    @Value("${app.commands.max-attempts:2}") private int maxAttempts;
    private final JsonMapper json = JsonMapper.builder().build();
    public CareService(Store db) { this.db=db; }
    public Object field(Map<String,Object> row,String key) {
        for(var entry:row.entrySet()) if(entry.getKey().equalsIgnoreCase(key)) return entry.getValue();
        return null;
    }
    public Map<String,Object> output(Map<String,Object> row) {
        Map<String,Object> result=new LinkedHashMap<>();
        for(var entry:row.entrySet()) {
            String key=entry.getKey();
            if(key.contains("_")||key.equals(key.toUpperCase(Locale.ROOT))) {
                String[] parts=key.toLowerCase(Locale.ROOT).split("_");
                StringBuilder converted=new StringBuilder(parts[0]);
                for(int i=1;i<parts.length;i++) if(!parts[i].isEmpty()) converted.append(Character.toUpperCase(parts[i].charAt(0))).append(parts[i].substring(1));
                key=converted.toString();
            }
            Object value=entry.getValue();
            if(value instanceof java.sql.Clob clob) {
                try { value=clob.getSubString(1,(int)clob.length()); }
                catch(java.sql.SQLException e) { throw new IllegalStateException("读取平面图失败",e); }
            }
            result.put(key,value);
        }
        return result;
    }
    public List<Map<String,Object>> outputList(List<Map<String,Object>> rows){return rows.stream().map(this::output).toList();}

    public Map<String,Object> required(Map<String,Object> row, String what) {
        if (row==null) throw new ApiException(HttpStatus.NOT_FOUND,what+"不存在");
        return row;
    }
    private void dimensions(Map<String,Object> row, Map<String,Object> body, Map<String,Object> defaults) {
        for (String key : List.of("modelHeight", "elevation")) {
            boolean height = key.equals("modelHeight");
            Object value = body.getOrDefault(key, field(defaults, height ? "MODEL_HEIGHT" : "ELEVATION"));
            if (value == null) continue;
            long cm = number(value, key);
            if (cm < (height ? 1 : 0) || cm > 10000) {
                throw new IllegalArgumentException(height ? "高度应为 1～10000 厘米" : "离地高度应为 0～10000 厘米");
            }
            row.put(key, cm);
        }
    }

    public long number(Object v,String field) {
        try { return Long.parseLong(String.valueOf(v)); }
        catch (Exception e) { throw new IllegalArgumentException(field+"必须是整数"); }
    }
    public String name(Object v,String field) {
        String s=v==null?"":String.valueOf(v).trim();
        if(s.isEmpty()||s.length()>100) throw new IllegalArgumentException(field+"长度必须为1到100");
        return s;
    }
    public String encode(Object v) { return json.writeValueAsString(v); }
    @SuppressWarnings("unchecked")
    public Map<String,Object> decode(String s) { return json.readValue(s,Map.class); }

    @Transactional
    public void deleteRoom(long id) {
        if (db.lockRoom(id) == null) throw new ApiException(HttpStatus.NOT_FOUND, "房间不存在");
        if (db.roomFurnitureCount(id) > 0 || !db.roomDevices(id).isEmpty())
            throw new ApiException(HttpStatus.CONFLICT, "房间里还有家具或归属该房间的设备，无法删除");
        if (db.roomSampleCount(id) > 0)
            throw new ApiException(HttpStatus.CONFLICT, "此房间有历史采样记录，无法删除");
        db.deleteRoomComfort(id);
        db.unlinkRoom(id);
        db.deleteRoom(id);
    }

    @Transactional
    public Map<String,Object> addRoom(Map<String,Object> body) {
        int w=(int)number(body.get("width"),"width"), h=(int)number(body.get("height"),"height");
        if(w<100||h<100||w>10000||h>10000) throw new IllegalArgumentException("画布宽高须在100到10000之间");
        Map<String,Object> row=new HashMap<>(Map.of("name",name(body.get("name"),"name"),"width",w,"height",h));
        db.addRoom(row);
        Map<String,Object> family=required(db.firstFamily(),"家庭");
        db.addFamilyRoom(number(field(family,"ID"),"familyId"),number(row.get("id"),"id"));
        db.addComfort(Map.of("roomId",number(row.get("id"),"id"),"minTemperature",22,"maxTemperature",26,"manualOverride",false));
        return required(db.room(number(row.get("id"),"id")),"房间");
    }
    @Transactional
    public String saveLayout(long roomId,String payload) {
        if(db.lockRoom(roomId)==null) throw new ApiException(HttpStatus.NOT_FOUND,"房间不存在");
        Map<String,Object> room=required(db.room(roomId),"房间");
        if(payload.length()>1_000_000)throw new IllegalArgumentException("布局 JSON 超过大小限制");
        Map<String,Object> value;
        try { value=decode(payload); }
        catch(RuntimeException e) { throw new IllegalArgumentException("布局 JSON 格式无效",e); }
        if(value==null)throw new IllegalArgumentException("布局必须是 JSON 对象");
        LayoutValidator.validate(value,roomId,number(field(room,"WIDTH"),"width"),number(field(room,"HEIGHT"),"height"));
        long previous=number(decode(db.layout(roomId)).getOrDefault("layoutVersion",0),"layoutVersion");
        if(number(value.getOrDefault("layoutVersion",0),"layoutVersion")!=previous+1)
            throw new ApiException(HttpStatus.CONFLICT,"布局版本已变化，请刷新后再保存");
        db.saveLayout(roomId,encode(value)); return db.layout(roomId);
    }
    @Transactional
    public Map<String,Object> addItem(Map<String,Object> body) {
        long roomId=number(body.get("roomId"),"roomId");
        Map<String,Object> room=required(db.room(roomId),"房间");
        String type=name(body.get("type"),"type").toUpperCase(Locale.ROOT);
        db.lockTemplate(type);
        Map<String,Object> furnitureType=required(db.furnitureType(type),"家具类型");
        int x=(int)number(body.get("x"),"x"),y=(int)number(body.get("y"),"y");
        int w=(int)number(body.getOrDefault("width",field(furnitureType,"DEFAULT_WIDTH")),"width"),h=(int)number(body.getOrDefault("height",field(furnitureType,"DEFAULT_HEIGHT")),"height");
        if(x<0||y<0||w<=0||h<=0||x+w>number(field(room,"WIDTH"),"width")||y+h>number(field(room,"HEIGHT"),"height"))
            throw new IllegalArgumentException("家具坐标或尺寸超出房间画布");
        Map<String,Object> row=new HashMap<>();
        row.put("roomId",roomId); row.put("type",type); row.put("name",name(body.get("name"),"name"));
        row.put("x",x);row.put("y",y);row.put("width",w);row.put("height",h);
        row.put("rotation",body.containsKey("rotation")?number(body.get("rotation"),"rotation"):0);
        dimensions(row, body, furnitureType);
        Object deviceId=body.get("deviceId");
        if (Boolean.TRUE.equals(body.get("createDevice"))) {
            Object code = field(furnitureType,"DEVICE_TYPE");
            if (code == null || deviceId != null) throw new IllegalArgumentException("请选择设备类型且不要指定已有设备");
            Map<String,Object> initial = switch (code.toString()) {
                case "AC" -> Map.of("power",false,"mode","AUTO","fanSpeed","AUTO","targetTemperature",26);
                case "LIGHT" -> Map.of("power",false,"brightness",50,"colorTemperature",4000);
                case "CURTAIN" -> Map.of("position",0);
                default -> Map.of();
            };
            deviceId = addDevice(Map.of("roomId",roomId,"name",row.get("name"),"type",code,"state",initial)).get("id");
        }
        if(deviceId!=null) {
            Map<String,Object> device=required(db.device(number(deviceId,"deviceId")),"设备");
            if(number(field(device,"ROOM_ID"),"roomId")!=roomId) throw new IllegalArgumentException("设备与家具必须属于同一房间");
            if(!Objects.equals(field(furnitureType,"DEVICE_TYPE"),field(device,"TYPE"))) throw new IllegalArgumentException("家具类型与设备类型不匹配");
            if(db.deviceLinks(number(deviceId,"deviceId"))>0) throw new ApiException(HttpStatus.CONFLICT,"设备已经关联另一件家具");
            row.put("deviceId",number(deviceId,"deviceId"));
        }
        LayoutValidator.checkItem(decode(db.layout(roomId)),row);
        db.addItem(row); return required(db.item(number(row.get("id"),"id")),"家具");
    }
    @Transactional
    public Map<String,Object> addFurnitureType(Map<String,Object> body) {
        String code=name(body.get("code"),"code").toUpperCase(Locale.ROOT);
        if(!code.matches("[A-Z0-9_]{2,40}"))throw new IllegalArgumentException("家具类型代码格式不正确");
        if(db.furnitureType(code)!=null)throw new ApiException(HttpStatus.CONFLICT,"家具类型已存在");
        long width=number(body.get("defaultWidth"),"defaultWidth"),height=number(body.get("defaultHeight"),"defaultHeight");
        if(width<=0||height<=0||width>10000||height>10000)throw new IllegalArgumentException("默认尺寸必须大于0且不超过10000");
        Object deviceType=body.get("deviceType");
        if(body.containsKey("capabilities")){
            if(!code.equals(deviceType))throw new IllegalArgumentException("新设备类型必须与模板代码一致");
            addDeviceType(Map.of("code",code,"capabilities",body.get("capabilities")));
        }
        if(deviceType!=null)required(db.deviceType(String.valueOf(deviceType)),"设备类型");
        Map<String,Object> row=new HashMap<>();row.put("code",code);row.put("name",name(body.get("name"),"name"));row.put("category",name(body.get("category"),"category"));
        row.put("defaultWidth",width);row.put("defaultHeight",height);row.put("deviceType",deviceType);
        dimensions(row, body, Map.of());
        if(body.get("sketch")!=null && !(body.get("sketch") instanceof String)) throw new IllegalArgumentException("图片格式无效");
        String sketch=(String)body.get("sketch");
        if(sketch!=null) {
            if(sketch.length()>300000 || !sketch.startsWith("data:image/png;base64,"))
                throw new IllegalArgumentException("请上传不超过 220 KB 的 PNG 示意图");
            byte[] data=Base64.getDecoder().decode(sketch.substring(22));
            if(data.length<24 || java.nio.ByteBuffer.wrap(data).getLong()!=0x89504e470d0a1a0aL)
                throw new IllegalArgumentException("无效的 PNG 图片");
        }
        db.addFurnitureType(row);
        db.preview(code,sketch);
        return output(required(db.furnitureType(code),"家具类型"));
    }

    @Transactional
    public void removeTemplate(String raw) {
        String code=name(raw,"code").toUpperCase(Locale.ROOT);
        if(Set.of("BED","SOFA","WARDROBE","TABLE","TOILET","STOVE","AC","CURTAIN","LIGHT","SENSOR","PRESENCE","GAS_ALARM").contains(code))
            throw new ApiException(HttpStatus.CONFLICT,"预置类型不可删除");
        db.lockTemplate(code);
        var type=required(db.furnitureType(code),"类型");
        boolean device=code.equals(field(type,"DEVICE_TYPE"));
        if(device) db.lockDeviceType(code);
        if(db.referencesToType(code)>0) throw new ApiException(HttpStatus.CONFLICT,"仍有物品、设备或其他模板引用该类型，请先移除引用");
        db.deletePreview(code);
        db.deleteTemplate(code);
        if(device) db.deleteDeviceType(code);
    }
    public Map<String,Object> updateItem(long id,Map<String,Object> body) {
        Map<String,Object> old=required(db.item(id),"家具");
        Map<String,Object> room=required(db.room(number(field(old,"ROOM_ID"),"roomId")),"房间");
        int x=(int)number(body.getOrDefault("x",field(old,"X")),"x"),y=(int)number(body.getOrDefault("y",field(old,"Y")),"y");
        int w=(int)number(body.getOrDefault("width",field(old,"WIDTH")),"width"),h=(int)number(body.getOrDefault("height",field(old,"HEIGHT")),"height");
        if(x<0||y<0||w<=0||h<=0||x+w>number(field(room,"WIDTH"),"width")||y+h>number(field(room,"HEIGHT"),"height"))
            throw new IllegalArgumentException("家具坐标或尺寸超出房间画布");
        Map<String,Object> row=new HashMap<>(); row.put("id",id); row.put("name",name(body.getOrDefault("name",field(old,"NAME")),"name"));
        row.put("x",x);row.put("y",y);row.put("width",w);row.put("height",h);
        row.put("rotation",number(body.getOrDefault("rotation",field(old,"ROTATION")),"rotation"));
        dimensions(row, body, old);
        LayoutValidator.checkItem(decode(db.layout(number(field(old,"ROOM_ID"),"roomId"))),row);
        db.updateItem(row);return required(db.item(id),"家具");
    }
    @Transactional
    public List<Map<String,Object>> importItems(long roomId,List<Map<String,Object>> rows) {
        required(db.room(roomId),"房间");
        if(rows.size()>500) throw new IllegalArgumentException("一次最多导入500条");
        List<Map<String,Object>> added=new ArrayList<>();
        for(int i=0;i<rows.size();i++) {
            try {
                Map<String,Object> row=new HashMap<>(rows.get(i));
                if(row.containsKey("id")) throw new IllegalArgumentException("不允许指定已有物品 ID");
                row.put("roomId",roomId);added.add(addItem(row));
            } catch(RuntimeException e) { throw new IllegalArgumentException("第"+(i+1)+"条物品："+e.getMessage(),e); }
        }
        return added;
    }
    public Map<String,Object> capability(String type,String key) {
        Map<String,Object> row=required(db.deviceType(type),"设备类型");
        Object value=decode(String.valueOf(field(row,"CAPABILITIES_JSON"))).get(key);
        if(!(value instanceof Map<?,?>)) throw new IllegalArgumentException("设备类型不支持能力 "+key);
        @SuppressWarnings("unchecked") Map<String,Object> found=(Map<String,Object>)value;
        if(found==null) throw new IllegalArgumentException("设备类型不支持能力 "+key);
        return found;
    }
    public Map<String,Object> addDeviceType(Map<String,Object> body) {
        String code=name(body.get("code"),"code").toUpperCase(Locale.ROOT);
        if(!code.matches("[A-Z0-9_]{2,30}"))throw new IllegalArgumentException("类型代码只允许大写字母、数字和下划线");
        if(db.deviceType(code)!=null)throw new ApiException(HttpStatus.CONFLICT,"设备类型已存在");
        if(!(body.get("capabilities") instanceof Map<?,?> caps)||caps.isEmpty())throw new IllegalArgumentException("capabilities 必须是非空对象");
        for(var entry:caps.entrySet()) {
            if(!(entry.getKey() instanceof String key)||!key.matches("[A-Za-z][A-Za-z0-9_]{0,39}"))
                throw new IllegalArgumentException("能力名称格式不正确");
            if(!(entry.getValue() instanceof Map<?,?> descriptor))throw new IllegalArgumentException(key+" 的描述必须是对象");
            Object writable=descriptor.get("writable");
            if(!(writable instanceof Boolean))throw new IllegalArgumentException(key+" 缺少布尔型 writable");
            String dataType=String.valueOf(descriptor.get("type"));
            if(!List.of("boolean","number","enum").contains(dataType))throw new IllegalArgumentException(key+" 的 type 无效");
            if(dataType.equals("number")&&Boolean.TRUE.equals(writable)) {
                if(!(descriptor.get("min") instanceof Number min)||!(descriptor.get("max") instanceof Number max)
                    ||!Double.isFinite(min.doubleValue())||!Double.isFinite(max.doubleValue())||min.doubleValue()>=max.doubleValue())
                    throw new IllegalArgumentException(key+" 须有有效的 min/max 范围");
            }
            if(dataType.equals("enum")&&(!(descriptor.get("values") instanceof List<?> values)||values.isEmpty()))
                throw new IllegalArgumentException(key+" 须有非空 values 列表");
        }
        db.addDeviceType(Map.of("code",code,"capabilitiesJson",encode(caps)));
        return output(required(db.deviceType(code),"设备类型"));
    }
    @Transactional
    public Map<String,Object> addDevice(Map<String,Object> body) {
        long roomId=number(body.get("roomId"),"roomId");required(db.room(roomId),"房间");
        String type=name(body.get("type"),"type").toUpperCase(Locale.ROOT);db.lockDeviceType(type);required(db.deviceType(type),"设备类型");
        if(!(body.get("state") instanceof Map<?,?> state))throw new IllegalArgumentException("state 必须是对象");
        for(var entry:state.entrySet()) {
            if(!(entry.getKey() instanceof String key))throw new IllegalArgumentException("状态键必须是字符串");
            validateValue(capability(type,key),key,entry.getValue());
        }
        Map<String,Object> row=new HashMap<>();row.put("roomId",roomId);row.put("type",type);row.put("name",name(body.get("name"),"name"));row.put("online",true);
        Map<Object,Object> initial=new HashMap<>(state);
        if(type.equals("AC")) initial.putIfAbsent("fanSpeed","AUTO");
        if(type.equals("LIGHT")) initial.putIfAbsent("colorTemperature",4000);
        row.put("stateJson",encode(initial));
        db.addDevice(row);return output(required(db.device(number(row.get("id"),"id")),"设备"));
    }
    public Map<String,Object> validateCommand(Map<String,Object> device,String key,Object value) {
        Map<String,Object> cap=capability(String.valueOf(field(device,"TYPE")),key);
        if(Boolean.FALSE.equals(cap.get("writable"))) throw new IllegalArgumentException("传感器能力只读");
        validateValue(cap,key,value);
        return cap;
    }
    private void validateValue(Map<String,Object> cap,String key,Object value) {
        switch(String.valueOf(cap.get("type"))) {
            case "boolean" -> { if(!(value instanceof Boolean)) throw new IllegalArgumentException(key+"必须是布尔值"); }
            case "enum" -> { if(!((List<?>)cap.get("values")).contains(value)) throw new IllegalArgumentException(key+"的取值无效"); }
            case "number" -> {
                if(!(value instanceof Number n)||!Double.isFinite(n.doubleValue())
                    ||(cap.get("min") instanceof Number min&&n.doubleValue()<min.doubleValue())
                    ||(cap.get("max") instanceof Number max&&n.doubleValue()>max.doubleValue()))
                    throw new IllegalArgumentException(key+"超出允许范围");
            }
            default -> throw new IllegalArgumentException(key+"的数据类型无效");
        }
    }
    @Transactional
    public Map<String,Object> submit(long deviceId,Map<String,Object> body) {
        Map<String,Object> device=required(db.device(deviceId),"设备");
        if(!Boolean.TRUE.equals(field(device,"ONLINE"))) throw new ApiException(HttpStatus.CONFLICT,"设备离线");
        String key=name(body.get("capability"),"capability");Object value=body.get("value");
        validateCommand(device,key,value);
        String id=UUID.randomUUID().toString();
        db.addCommand(Map.of("requestId",id,"deviceId",deviceId,"capability",key,"value",String.valueOf(value)));
        db.addCommandOrder(id);
        db.addAttempt(id);
        return required(db.command(id),"命令");
    }
    @Transactional
    public Map<String,Object> claim(String requestId) {
        required(db.command(requestId),"命令");
        if(db.claim(requestId)!=1) throw new ApiException(HttpStatus.CONFLICT,"命令已经被领取或结束");
        db.incrementAttempt(requestId);
        Map<String,Object> claimed=new HashMap<>(required(db.command(requestId),"命令"));
        claimed.put("attempt",db.attemptCount(requestId));
        return claimed;
    }
    @Transactional
    public Map<String,Object> report(String requestId,Map<String,Object> body) {
        Map<String,Object> command=required(db.command(requestId),"命令");
        if(!"DISPATCHED".equals(field(command,"STATUS"))) throw new ApiException(HttpStatus.CONFLICT,"命令未领取或已经结束，不能回报");
        if(number(body.get("attempt"),"attempt")!=db.attemptCount(requestId)) throw new ApiException(HttpStatus.CONFLICT,"过期的执行回报");
        String status=String.valueOf(body.get("status"));
        if(!List.of("SUCCESS","FAILED").contains(status)) throw new IllegalArgumentException("status 须为 SUCCESS 或 FAILED");
        Map<String,Object> device=required(db.lockDevice(number(field(command,"DEVICE_ID"),"deviceId")),"设备");
        Object actual=body.get("actualValue");
        if("SUCCESS".equals(status)) validateCommand(device,String.valueOf(field(command,"CAPABILITY")),actual);
        Map<String,Object> update=new HashMap<>();update.put("requestId",requestId);update.put("status",status);
        update.put("actualValue",actual==null?null:String.valueOf(actual));update.put("errorMessage",body.get("errorMessage"));
        if(db.finishCommand(update)!=1) throw new ApiException(HttpStatus.CONFLICT,"重复回报");
        updates.changed();
        if("SUCCESS".equals(status) && db.newerSuccess(number(field(device,"ID"),"id"),requestId)==0) {
            Map<String,Object> state=decode(String.valueOf(field(device,"STATE_JSON")));
            state.put(String.valueOf(field(command,"CAPABILITY")),actual);
            String stateJson=encode(state);
            db.setState(number(field(device,"ID"),"id"),stateJson);
            db.addStateHistory(Map.of("deviceId",number(field(device,"ID"),"id"),"requestId",requestId,
                "capability",String.valueOf(field(command,"CAPABILITY")),"actualValue",String.valueOf(actual),"stateJson",stateJson));
        }
        return required(db.command(requestId),"命令");
    }
    @Transactional
    public void expireCommands() {
        Instant now=Instant.now();
        db.expireUnclaimed(java.sql.Timestamp.from(now.minusSeconds((long)timeoutSeconds*maxAttempts)));
        for(Map<String,Object> command:db.dispatchedCommands()) {
            Object updated=field(command,"UPDATED_AT");
            Instant at=updated instanceof java.sql.Timestamp t?t.toInstant():((java.time.LocalDateTime)updated).atZone(java.time.ZoneId.systemDefault()).toInstant();
            if(now.isBefore(at.plusSeconds(timeoutSeconds)))continue;
            String id=String.valueOf(field(command,"REQUEST_ID"));
            if(db.attemptCount(id)<maxAttempts)db.retry(id);
            else db.timeout(id);
        }
    }
    public Map<String,Object> sample(long sensorId,Map<String,Object> body) {
        Map<String,Object> device=required(db.device(sensorId),"传感器");
        if(!"SENSOR".equals(field(device,"TYPE"))) throw new IllegalArgumentException("仅传感器可上报环境采样");
        if(!Boolean.TRUE.equals(field(device,"ONLINE"))) throw new ApiException(HttpStatus.CONFLICT,"传感器离线，不能上报采样");
        double t=decimal(body.get("temperature"),"temperature"),h=decimal(body.get("humidity"),"humidity");
        if(t< -40||t>80||h<0||h>100) throw new IllegalArgumentException("温湿度超出模拟范围");
        long roomId=number(field(device,"ROOM_ID"),"roomId");
        db.addSample(Map.of("sensorId",sensorId,"roomId",roomId,"temperature",t,"humidity",h));
        return db.latestSample(roomId);
    }
    private double decimal(Object value,String field) {
        try { return new BigDecimal(String.valueOf(value)).doubleValue(); }
        catch(Exception e) { throw new IllegalArgumentException(field+"必须是数字"); }
    }
    public Map<String,Object> setEnvironment(Map<String,Object> body){
        double outdoor=decimal(body.get("outdoorTemperature"),"outdoorTemperature");
        if(outdoor< -40||outdoor>60)throw new IllegalArgumentException("室外温度须在 -40 到 60℃ 之间");
        String season=name(body.get("season"),"season").toUpperCase(Locale.ROOT);
        if(!List.of("SPRING","SUMMER","AUTUMN","WINTER").contains(season))throw new IllegalArgumentException("季节须为 SPRING/SUMMER/AUTUMN/WINTER");
        long light=number(body.get("lightLevel"),"lightLevel");
        if(light<0||light>100)throw new IllegalArgumentException("光照须在 0 到 100 之间");
        db.setEnvironment(Map.of("outdoorTemperature",outdoor,"season",season,"lightLevel",light));
        return output(required(db.environment(),"室外环境"));
    }
    public Map<String,Object> setComfort(long roomId,Map<String,Object> body){
        required(db.room(roomId),"房间");
        double min=decimal(body.get("minTemperature"),"minTemperature"),max=decimal(body.get("maxTemperature"),"maxTemperature");
        if(min<16||max>30||min>=max)throw new IllegalArgumentException("舒适区间须在16到30℃内，且下限小于上限");
        boolean manual=Boolean.TRUE.equals(field(required(db.comfort(roomId),"舒适区间"),"MANUAL_OVERRIDE"));
        db.setComfort(Map.of("roomId",roomId,"minTemperature",min,"maxTemperature",max,"manualOverride",manual));
        return output(required(db.comfort(roomId),"舒适区间"));
    }
    public Map<String,Object> setManualOverride(long roomId,Map<String,Object> body){
        if(!(body.get("manualOverride") instanceof Boolean manual))throw new IllegalArgumentException("manualOverride 必须是布尔值");
        Map<String,Object> old=required(db.comfort(roomId),"舒适区间");
        db.setComfort(Map.of("roomId",roomId,"minTemperature",field(old,"MIN_TEMPERATURE"),"maxTemperature",field(old,"MAX_TEMPERATURE"),"manualOverride",manual));
        return output(required(db.comfort(roomId),"舒适区间"));
    }
}
