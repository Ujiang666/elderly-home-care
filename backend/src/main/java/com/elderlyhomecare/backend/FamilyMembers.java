package com.elderlyhomecare.backend;

import java.util.*;
import java.security.*;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.config.annotation.*;
import jakarta.servlet.http.*;

@RestController
@RequestMapping("/api/family")
class FamilyMembers implements WebMvcConfigurer {
    private final JdbcTemplate sql;
    private final CareEvents events;
    private final PasswordEncoder encoder;
    private final Store db;
    FamilyMembers(JdbcTemplate sql,CareEvents events,PasswordEncoder encoder,Store db){
        this.sql=sql;this.events=events;this.encoder=encoder;this.db=db;
    }

    @Override public void addInterceptors(InterceptorRegistry registry){
        registry.addInterceptor(new org.springframework.web.servlet.HandlerInterceptor(){
            @Override public boolean preHandle(HttpServletRequest req,HttpServletResponse res,Object handler){
                if(!req.isUserInRole("CHILD"))return true;
                var session=req.getSession(false);
                if(session==null)return true;
                var user=req.getUserPrincipal().getName();
                if(sql.queryForObject("SELECT COUNT(*) FROM users WHERE username=? AND family_id IS NOT NULL",Integer.class,user)==1
                    && sql.queryForObject("SELECT COUNT(*) FROM member_removals WHERE username=? AND removed_ms>=?",Integer.class,user,session.getCreationTime())==0)return true;
                session.invalidate();
                res.setStatus(401);
                return false;
            }
        }).addPathPatterns("/api/**").excludePathPatterns("/api/family/join");
    }

    private long family(Authentication actor){
        return sql.queryForObject("SELECT family_id FROM users WHERE username=? AND role='ELDER'",Long.class,actor.getName());
    }
    private String digest(String token){
        try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));}
        catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);}
    }
    @GetMapping("/members")
    public List<Map<String,Object>> members(Authentication actor){
        return sql.query("SELECT username,display_name FROM users WHERE family_id=? AND role='CHILD' ORDER BY id",
            (r,i)->Map.<String,Object>of("username",r.getString(1),"name",r.getString(2),"granted",events.privacy(r.getString(1)).get("granted")),family(actor));
    }
    @PostMapping("/invite")
    @Transactional
    public Map<String,Object> invite(Authentication actor){
        return issue(family(actor));
    }

    @PostMapping("/invite-elder")
    @Transactional
    public Map<String,Object> inviteElder(Authentication actor) {
        long id=sql.queryForObject("SELECT family_id FROM users WHERE username=? AND role='CHILD' FOR UPDATE",Long.class,actor.getName());
        if(!events.preparing(actor.getName())) throw new IllegalArgumentException("只有尚未绑定老人的家庭创建者可邀请老人");
        return issue(id);
    }

    private Map<String,Object> issue(long id){
        String code=UUID.randomUUID().toString().replace("-","").substring(0,16);
        sql.update("DELETE FROM join_tokens WHERE family_id=?",id);
        sql.update("INSERT INTO join_tokens(family_id,token_hash,expires) VALUES(?,?,?)",id,digest(code),System.currentTimeMillis()+900000);
        return Map.of("code",code);
    }
    public record Join(String username,String password,String code,String role){
        public Join(String username,String password,String code){this(username,password,code,"child");}
    }
    @PostMapping("/join")
    @Transactional
    public void join(@RequestBody Join body){
        if(body.username()==null||!body.username().matches("[a-zA-Z0-9_]{3,32}")||body.code()==null)
            throw new IllegalArgumentException("账号请使用 3 至 32 位字母、数字或下划线");
        if(body.password()==null||body.password().isBlank()||body.password().length()<8||body.password().getBytes(StandardCharsets.UTF_8).length>72)
            throw new IllegalArgumentException("密码至少 8 位，最多 72 字节");
        String hash=digest(body.code().trim().toLowerCase(Locale.ROOT));
        var families=sql.queryForList("SELECT family_id FROM join_tokens WHERE token_hash=? AND expires>? FOR UPDATE",Long.class,hash,System.currentTimeMillis());
        if(families.isEmpty())throw new IllegalArgumentException("邀请码无效或已过期");
        long id=families.getFirst();
        String name=body.username();
        boolean needsElder=sql.queryForObject("SELECT COUNT(*) FROM users WHERE family_id=? AND role='ELDER'",Integer.class,id)==0;
        String role=needsElder?"ELDER":"CHILD";
        if(!role.equalsIgnoreCase(body.role()==null?"child":body.role()))
            throw new IllegalArgumentException(needsElder?"该邀请码仅供老人加入":"该邀请码仅供家庭管理员加入");
        var users=sql.queryForList("SELECT username FROM users WHERE LOWER(username)=LOWER(?)",String.class,name);
        if(users.isEmpty()){
            db.addUser(Map.of("username",name,"displayName",name,"passwordHash",encoder.encode(body.password()),"familyId",id,"role",role));
        }else{
            if(needsElder) throw new IllegalArgumentException("账号已使用，请更换账号");
            var old=sql.queryForList("SELECT password_hash FROM users WHERE username=? AND family_id IS NULL AND role='CHILD' FOR UPDATE",String.class,users.getFirst());
            if(!users.getFirst().equals(name)||old.isEmpty()||!encoder.matches(body.password(),old.getFirst()))
                throw new IllegalArgumentException("账号已使用。重新加入请使用原账号和密码");
            sql.update("UPDATE users SET family_id=? WHERE username=?",id,name);
        }
        sql.update("DELETE FROM join_tokens WHERE token_hash=?",hash);
    }
    @DeleteMapping("/members/{username}")
    @Transactional
    public void remove(Authentication actor,@PathVariable String username){
        events.share(actor,username,false);
        sql.update("INSERT INTO member_removals(username,removed_ms) VALUES(?,?)",username,System.currentTimeMillis());
        sql.update("UPDATE users SET family_id=NULL WHERE username=? AND role='CHILD' AND family_id=?",username,family(actor));
    }
}
