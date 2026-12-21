package com.elderlyhomecare.backend;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/house-layout")
@Transactional
public class HouseLayouts {
    private final Store db;
    private final CareService care;

    HouseLayouts(Store db,CareService care) { this.db=db; this.care=care; }

    public record Snapshot(String revision,List<Map<String,Object>> rooms,List<Map<String,Object>> furniture) {}
    public record RoomEdit(Long id,String name,int width,int height,Map<String,Object> layout,List<Map<String,Object>> items) {}
    public record Edit(String revision,List<RoomEdit> rooms) {}

    @GetMapping
    public Snapshot snapshot() {
        var rooms=care.outputList(db.lockRooms());
        var items=care.outputList(db.lockItems());
        try {
            var bytes=care.encode(List.of(rooms,items)).getBytes(StandardCharsets.UTF_8);
            String revision=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
            return new Snapshot(revision,rooms,items);
        } catch(NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private long id(Map<String,Object> row) { return care.number(care.field(row,"ID"),"id"); }

    @PutMapping
    public void save(@RequestBody Edit edit) {
        var before=snapshot();
        if(!before.revision().equals(edit.revision()))
            throw new ApiException(HttpStatus.CONFLICT,"户型或物品已被修改，本次未写入。请刷新后核对。");
        if(edit.rooms()==null) throw new IllegalArgumentException("缺少房间数据");
        var existing=new HashSet<Long>();
        for(var room:before.rooms()) existing.add(id(room));
        var old=new HashMap<Long,Map<String,Object>>();
        for(var item:before.furniture()) old.put(id(item),item);
        var create=new ArrayList<Map<String,Object>>();
        var keep=new HashSet<Long>();
        for(var room:edit.rooms()) {
            if(room==null || room.layout()==null || room.items()==null) throw new IllegalArgumentException("房间数据不完整");
            long roomId;
            if(room.id()==null) roomId=id(care.addRoom(Map.of("name",care.name(room.name(),"name"),"width",room.width(),"height",room.height())));
            else {
                if(!existing.remove(room.id())) throw new IllegalArgumentException("房间编号无效或重复");
                roomId=room.id();
            }
            var layout=new HashMap<>(room.layout());
            layout.put("roomId",roomId);
            care.saveLayout(roomId,care.encode(layout));
            for(var item:room.items()) {
                var row=new HashMap<>(item);
                row.remove("createDevice");
                row.put("roomId",roomId);
                Object raw=row.remove("id");
                if(raw!=null) {
                    long itemId=care.number(raw,"id");
                    var prev=care.required(old.get(itemId),"家具");
                    if(!Objects.equals(prev.get("type"),row.get("type"))) throw new IllegalArgumentException("物品类型不一致");
                    if(care.number(prev.get("roomId"),"roomId")==roomId &&
                       Objects.equals(Objects.toString(prev.get("deviceId")),Objects.toString(row.get("deviceId")))) {
                        if(!keep.add(itemId)) throw new IllegalArgumentException("物品重复");
                        care.updateItem(itemId,row);
                        continue;
                    }
                }
                create.add(row);
            }
        }
        if(!existing.isEmpty()) throw new IllegalArgumentException("房间列表不完整");
        for(long id:old.keySet()) if(!keep.contains(id)) db.deleteItem(id);
        for(var item:create) care.addItem(item);
    }
}
