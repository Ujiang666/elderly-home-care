package com.elderlyhomecare.backend;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class TemperatureAdviceService {
    private final Store db;
    private final JsonMapper json=JsonMapper.builder().build();
    public TemperatureAdviceService(Store db){this.db=db;}

    public Map<String,Object> advise(long roomId){
        if(db.room(roomId)==null)throw new ApiException(HttpStatus.NOT_FOUND,"房间不存在");
        Map<String,Object> sample=db.latestSample(roomId);
        Map<String,Object> environment=db.environment();
        Map<String,Object> comfort=db.comfort(roomId);
        if(environment==null||comfort==null)throw new IllegalStateException("温控输入数据尚未初始化");
        Map<String,Object> ac=db.roomDevices(roomId).stream().filter(d->"AC".equals(field(d,"TYPE"))).findFirst().orElse(null);
        Map<String,Object> input=new LinkedHashMap<>();
        input.put("roomId",roomId);
        input.put("temperature",sample==null?null:field(sample,"TEMPERATURE"));
        input.put("humidity",sample==null?null:field(sample,"HUMIDITY"));
        input.put("sampledAt",sample==null?null:field(sample,"SAMPLED_AT"));
        input.put("outdoorTemperature",field(environment,"OUTDOOR_TEMPERATURE"));
        input.put("season",field(environment,"SEASON"));
        input.put("comfortMin",field(comfort,"MIN_TEMPERATURE"));
        input.put("comfortMax",field(comfort,"MAX_TEMPERATURE"));
        input.put("manualOverride",field(comfort,"MANUAL_OVERRIDE"));
        input.put("acState",ac==null?null:json.readValue(String.valueOf(field(ac,"STATE_JSON")),Map.class));
        Map<String,Object> result=new LinkedHashMap<>();
        result.put("action",sample==null?"NO_DATA":"MANUAL_ONLY");
        result.put("input",input);
        result.put("suggestedTargetTemperature",null);
        result.put("pendingCommand",null);
        result.put("explanation",sample==null?"该房间暂无温湿度采样，不能形成建议":"当前阶段仅汇总温控输入；自动判断与滞回尚未启用，不下发命令");
        return result;
    }
    private Object field(Map<String,Object> row,String key){
        for(var entry:row.entrySet())if(entry.getKey().equalsIgnoreCase(key))return entry.getValue();
        return null;
    }
}
