package com.elderlyhomecare.backend;

import java.util.*;

public final class FurnitureCsv {
    private FurnitureCsv(){}
    private static final List<String> HEADERS=List.of("type","name","x","y","width","height","rotation","deviceId");

    public static String export(List<Map<String,Object>> items) {
        StringBuilder csv=new StringBuilder(String.join(",",HEADERS)).append("\r\n");
        for(Map<String,Object> item:items) {
            for(int i=0;i<HEADERS.size();i++) {
                if(i>0)csv.append(',');
                Object value=item.get(HEADERS.get(i));
                if(value==null)continue;
                String text=String.valueOf(value);
                if(!text.isEmpty()&&"=+-@".indexOf(text.charAt(0))>=0)text="'"+text;
                csv.append('"').append(text.replace("\"","\"\"")).append('"');
            }
            csv.append("\r\n");
        }
        return csv.toString();
    }

    public static List<Map<String,Object>> parse(String csv) {
        if(csv.length()>1_000_000)throw new IllegalArgumentException("CSV 文件过大");
        List<List<String>> rows=new ArrayList<>();List<String> row=new ArrayList<>();StringBuilder cell=new StringBuilder();
        boolean quoted=false;
        for(int i=0;i<csv.length();i++) {
            char c=csv.charAt(i);
            if(c=='"') {
                if(quoted&&i+1<csv.length()&&csv.charAt(i+1)=='"'){cell.append('"');i++;}
                else quoted=!quoted;
            } else if(c==','&&!quoted){row.add(cell.toString());cell.setLength(0);}
            else if((c=='\n'||c=='\r')&&!quoted){
                if(c=='\r'&&i+1<csv.length()&&csv.charAt(i+1)=='\n')i++;
                row.add(cell.toString());cell.setLength(0);rows.add(row);row=new ArrayList<>();
            } else cell.append(c);
        }
        if(quoted)throw new IllegalArgumentException("CSV 引号未闭合");
        if(cell.length()>0||!row.isEmpty()){row.add(cell.toString());rows.add(row);}
        if(rows.isEmpty()||!rows.get(0).equals(HEADERS))throw new IllegalArgumentException("CSV 表头必须为 "+String.join(",",HEADERS));
        List<Map<String,Object>> result=new ArrayList<>();
        for(int i=1;i<rows.size();i++) {
            List<String> cells=rows.get(i);
            if(cells.size()!=HEADERS.size())throw new IllegalArgumentException("第"+(i+1)+"行列数不正确");
            Map<String,Object> item=new HashMap<>();
            for(int j=0;j<HEADERS.size();j++)if(!cells.get(j).isEmpty())item.put(HEADERS.get(j),cells.get(j));
            result.add(item);
        }
        return result;
    }
}
