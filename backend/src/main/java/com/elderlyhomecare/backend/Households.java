package com.elderlyhomecare.backend;

import java.util.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import jakarta.annotation.PreDestroy;

// Local course deployment: one application context, database and simulator per home.
@RestController
@ConditionalOnProperty(name="home.primary",matchIfMissing=true)
@RequestMapping("/api/households")
class Households {
    record Registration(String username,String password,String role) {}
    record Home(int id,String owner,String role) {}
    private final JdbcTemplate sql;
    private final PasswordEncoder encoder;
    private final org.springframework.core.env.Environment config;
    private final Map<Integer,ConfigurableApplicationContext> contexts=new HashMap<>();
    private final Map<Integer,Process> simulators=new HashMap<>();
    Households(JdbcTemplate sql,PasswordEncoder encoder,org.springframework.core.env.Environment config){
        this.config=config;
        this.sql=sql;
        this.encoder=encoder;
        sql.execute("CREATE TABLE IF NOT EXISTS child_owned_homes(storage_key VARCHAR(36) PRIMARY KEY)");
        sql.execute("CREATE TABLE IF NOT EXISTS home_directory(slot INT PRIMARY KEY,owner_name VARCHAR(32) UNIQUE NOT NULL,owner_hash VARCHAR(100) NOT NULL,storage_key VARCHAR(36) NOT NULL)");
    }

    @GetMapping public List<Home> homes(){
        return sql.query("SELECT slot,owner_name,CASE WHEN c.storage_key IS NULL THEN 'elder' ELSE 'child' END FROM home_directory h LEFT JOIN child_owned_homes c ON h.storage_key=c.storage_key ORDER BY slot",(rs,i)->new Home(rs.getInt(1),rs.getString(2),rs.getString(3)));
    }

    @PostMapping(headers="X-Requested-With=XMLHttpRequest")
    public synchronized Home register(@RequestBody Registration body) throws Exception {
        String name=body.username();
        if(name==null || !name.matches("[A-Za-z0-9_]{3,32}") || Set.of("simulator","elder","child").contains(name.toLowerCase(Locale.ROOT)))
            throw new IllegalArgumentException("请使用 3 至 32 位字母、数字或下划线，避开演示账号");
        if(body.password()==null || body.password().isBlank() || body.password().length()<8 || body.password().getBytes(StandardCharsets.UTF_8).length>72)
            throw new IllegalArgumentException("密码至少 8 位，最多 72 字节");
        var list=homes();
        if(list.stream().anyMatch(h->h.owner().equalsIgnoreCase(name))) throw new IllegalArgumentException("创建者账号已注册，请直接登录");
        int slot=list.size()+1;
        if(slot>8) throw new IllegalArgumentException("本机已达到 8 个新家庭的演示上限");
        String role=body.role()==null?"elder":body.role();
        if(!Set.of("elder","child").contains(role)) throw new IllegalArgumentException("请选择正确的角色");
        String key=UUID.randomUUID().toString();
        sql.update("INSERT INTO home_directory VALUES(?,?,?,?)",slot,name,encoder.encode(body.password()),key);
        try {
            if(role.equals("child")) sql.update("INSERT INTO child_owned_homes VALUES(?)",key);
            return start(slot,true);
        }
        catch(Exception e){sql.update("DELETE FROM child_owned_homes WHERE storage_key=?",key);sql.update("DELETE FROM home_directory WHERE slot=?",slot);throw e;}
    }

    @PostMapping(value="/open",headers="X-Requested-With=XMLHttpRequest")
    public synchronized Home open(@RequestBody Home requested) throws Exception {
        return start(requested.id(),false);
    }
    private Home start(int id,boolean creating) throws Exception {
        var home=homes().stream().filter(h->h.id()==id).findFirst().orElseThrow(()->new IllegalArgumentException("家庭不存在"));
        if(contexts.containsKey(id) && simulators.get(id).isAlive()) return home;
        var row=sql.queryForMap("SELECT owner_hash,storage_key FROM home_directory WHERE slot=?",id);
        var root=Path.of("").toAbsolutePath();
        if(root.endsWith("backend"))root=root.getParent();
        var script=root.resolve("simulator/src/index.mjs");
        if(!Files.isRegularFile(script))throw new IllegalArgumentException("请从项目根目录或 backend 启动服务");
        int port=18880+id;
        String secret=UUID.randomUUID().toString();
        var old=contexts.remove(id);
        if(old!=null)old.close();
        var app=new SpringApplication(BackendApplication.class);
        app.setRegisterShutdownHook(false);
        var props=new HashMap<String,Object>();
        props.put("home.primary","false");
        props.put("server.address","127.0.0.1");
        props.put("home.owner",home.owner());
        props.put("home.role",home.role().toUpperCase(Locale.ROOT));
        props.put("home.hash",row.get("owner_hash"));
        props.put("app.auth.simulator-password",secret);
        props.put("server.port",port);
        props.put("server.servlet.session.cookie.name","HOME"+id);
        String url=config.getRequiredProperty("spring.datasource.url");
        if(url.startsWith("jdbc:mysql://")) {
            String dbName="ehchome"+UUID.fromString(row.get("storage_key").toString()).toString().replace("-","");
            var legacy=root.resolve("backend/households/"+row.get("storage_key")+".mv.db");
            if(Files.exists(legacy)) throw new IllegalArgumentException("该家庭已有 H2 数据，请先迁移后再使用 MySQL");
            if(url.indexOf('/',13)<0) throw new IllegalArgumentException("MySQL 地址需要指定主库名");
            int query=url.indexOf('?');
            String familyUrl=url.substring(0,url.indexOf('/',13)+1)+dbName+(query<0?"":url.substring(query));
            if(creating) {
                sql.execute("CREATE DATABASE `"+dbName+"` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
            } else if(sql.queryForObject("SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name=?",Integer.class,dbName)!=1) {
                throw new IllegalArgumentException("家庭数据库缺失或无法访问，请检查权限及备份");
            }
            props.put("spring.datasource.url",familyUrl);
            props.put("spring.datasource.driver-class-name","com.mysql.cj.jdbc.Driver");
            props.put("spring.datasource.username",config.getRequiredProperty("spring.datasource.username"));
            props.put("spring.datasource.password",config.getProperty("spring.datasource.password",""));
            props.put("spring.sql.init.schema-locations","classpath:schema-mysql.sql,classpath:care.sql");
        } else {
            props.put("spring.datasource.url","jdbc:h2:file:"+root.resolve("backend/households/"+row.get("storage_key")).toString().replace((char)92,'/')+";MODE=MySQL");
            props.put("spring.datasource.driver-class-name","org.h2.Driver");
            props.put("spring.datasource.username","sa");
            props.put("spring.datasource.password","");
            props.put("spring.sql.init.schema-locations","classpath:schema.sql,classpath:care.sql");
        }
        props.put("spring.datasource.hikari.maximum-pool-size",4);
        app.addInitializers(c->c.getEnvironment().getPropertySources().addFirst(new MapPropertySource("family",props)));
        var ctx=app.run();
        try{
            var pb=new ProcessBuilder("node",script.toString(),"--backend=http://127.0.0.1:"+port,"--control-port="+(15880+id));
            var env=pb.environment();
            env.put("SIM_PARENT_PID",Long.toString(ProcessHandle.current().pid()));
            env.put("SIM_PASSWORD",secret);
            env.put("SIM_VIEWER_USER","simulator");
            env.put("SIM_VIEWER_PASSWORD",secret);
            env.put("SIM_USER","simulator");
            env.put("SIM_BACKEND","http://127.0.0.1:"+port);
            env.put("SIM_CONTROL_PORT",String.valueOf(15880+id));
            var proc=pb.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.INHERIT).start();
            simulators.put(id,proc);
            contexts.put(id,ctx);
            return home;
        }catch(Exception e){ctx.close();throw e;}
    }

    @PreDestroy synchronized void close(){
        simulators.values().forEach(Process::destroy);
        contexts.values().forEach(ConfigurableApplicationContext::close);
    }
}
