package com.elderlyhomecare.backend;

import java.util.List;
import java.util.Map;

public final class LayoutValidator {
    private LayoutValidator(){}

    public static void validate(Map<String,Object> layout,long roomId,long width,long height) {
        if(layout.containsKey("roomId")&&whole(layout.get("roomId"),"roomId")!=roomId)
            throw new IllegalArgumentException("布局的 roomId 与当前房间不一致");
        if(layout.containsKey("canvas")) {
            if(!(layout.get("canvas") instanceof Map<?,?> canvas)
                ||whole(canvas.get("width"),"canvas.width")!=width
                ||whole(canvas.get("height"),"canvas.height")!=height)
                throw new IllegalArgumentException("布局画布尺寸与房间不一致");
        }
        for(String group:List.of("walls","doors","windows")) {
            if(!(layout.get(group) instanceof List<?> elements)) throw new IllegalArgumentException(group+" 必须是数组");
            if(elements.size()>1000) throw new IllegalArgumentException(group+" 最多1000项");
            for(int i=0;i<elements.size();i++) {
                if(!(elements.get(i) instanceof Map<?,?> shape)) throw new IllegalArgumentException(group+" 第"+(i+1)+"项必须是对象");
                String at=group+" 第"+(i+1)+"项";
                if(group.equals("walls")) {
                    long x1=coordinate(shape,"x1",width,at),y1=coordinate(shape,"y1",height,at);
                    long x2=coordinate(shape,"x2",width,at),y2=coordinate(shape,"y2",height,at);
                    if(x1==x2&&y1==y2)throw new IllegalArgumentException(at+"墙体长度必须大于0");
                } else {
                    long x=coordinate(shape,"x",width,at),y=coordinate(shape,"y",height,at);
                    long w=whole(shape.get("width"),at+" width"),h=whole(shape.get("height"),at+" height");
                    if(w<=0||h<=0||w>width-x||h>height-y)throw new IllegalArgumentException(at+"尺寸超出画布");
                }
            }
        }
    }
    private static long coordinate(Map<?,?> shape,String field,long max,String at) {
        long value=whole(shape.get(field),at+" "+field);
        if(value<0||value>max)throw new IllegalArgumentException(at+" "+field+" 超出画布");
        return value;
    }
    private static long whole(Object value,String field) {
        if(!(value instanceof Number number)||!Double.isFinite(number.doubleValue())||number.doubleValue()!=Math.rint(number.doubleValue()))
            throw new IllegalArgumentException(field+" 必须是整数");
        return number.longValue();
    }
}
