package com.elderlyhomecare.backend;

import java.util.Map;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    @Bean PasswordEncoder passwordEncoder(){return new BCryptPasswordEncoder();}

    @Bean UserDetailsService users(Store db) {
        return username -> {
            Map<String,Object> row=db.user(username);
            if(row==null || ("CHILD".equals(field(row,"ROLE")) && field(row,"FAMILY_ID")==null))throw new UsernameNotFoundException("用户不存在");
            return User.withUsername(field(row,"USERNAME").toString())
                .password(String.valueOf(field(row,"PASSWORD_HASH")))
                .roles(String.valueOf(field(row,"ROLE"))).build();
        };
    }
    private Object field(Map<String,Object> row,String key){
        for(var entry:row.entrySet())if(entry.getKey().equalsIgnoreCase(key))return entry.getValue();
        return null;
    }

    @Bean SecurityFilterChain security(HttpSecurity http,CareEvents events) throws Exception {
        http.csrf(csrf->csrf.disable())
            .cors(Customizer.withDefaults())
            .authorizeHttpRequests(auth->auth
                .requestMatchers("/api/households","/api/households/open").permitAll()
                .requestMatchers(HttpMethod.GET,"/api/rooms","/api/devices","/api/device-types").hasAnyRole("SIMULATOR","ELDER","CHILD")
                .requestMatchers("/api/health").permitAll()
                .requestMatchers(HttpMethod.POST,"/api/family/join").permitAll()
                .requestMatchers("/api/family/invite-elder").hasRole("CHILD")
                .requestMatchers("/api/family/invite","/api/family/members","/api/family/members/**").hasRole("ELDER")
                .requestMatchers("/api/heartbeat","/api/simulator-session").hasRole("SIMULATOR")
                .requestMatchers("/api/simulator/habits").hasRole("SIMULATOR")
                .requestMatchers("/api/habits","/api/habits/**").hasRole("ELDER")
                .requestMatchers("/api/notifications").hasRole("ELDER")
                .requestMatchers(HttpMethod.PUT,"/api/privacy").hasRole("ELDER")
                .requestMatchers(HttpMethod.DELETE,"/api/furniture-types/*").hasRole("CHILD")
                .requestMatchers("/api/house-layout","/api/rooms/*/layout","/api/rooms/*/furniture","/api/rooms/*/furniture/**","/api/furniture","/api/furniture/*")
                .access((identity,request)->new org.springframework.security.authorization.AuthorizationDecision(
                    events.details(identity.get()) && (request.getRequest().getMethod().equals("GET") ||
                    identity.get().getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_CHILD")))))
                .requestMatchers(HttpMethod.GET,"/api/devices/*/state-history","/api/rooms/*/samples",
                    "/api/logs/commands","/api/devices/*/commands","/api/scenes/*/executions")
                .access((identity,request)->new org.springframework.security.authorization.AuthorizationDecision(events.details(identity.get())))
                .requestMatchers("/api/sensors/*/presence","/api/sensors/*/gas").hasRole("SIMULATOR")
                .requestMatchers(HttpMethod.POST,"/api/scenes","/api/scenes/recommend").hasRole("CHILD")
                .requestMatchers(HttpMethod.PUT,"/api/lighting-roles","/api/scenes/**","/api/care-settings").hasRole("CHILD")
                .requestMatchers(HttpMethod.DELETE,"/api/scenes/*").hasRole("CHILD")
                .requestMatchers(HttpMethod.OPTIONS,"/**").permitAll()
                .requestMatchers("/api/commands/pending","/api/commands/*/claim","/api/commands/*/report","/api/commands/*/timeout","/api/sensors/*/samples","/api/devices/*/online").hasRole("SIMULATOR")
                .requestMatchers("/api/users").hasRole("CHILD")
                .requestMatchers(HttpMethod.PUT,"/api/environment").hasRole("SIMULATOR")
                .requestMatchers(HttpMethod.POST,"/api/rooms","/api/furniture-types","/api/device-types","/api/devices","/api/furniture","/api/rooms/*/furniture/import","/api/rooms/*/furniture/import.csv").hasRole("CHILD")
                .requestMatchers(HttpMethod.PUT,"/api/devices/*","/api/rooms/*/layout","/api/rooms/*/comfort","/api/furniture/*").hasRole("CHILD")
                .requestMatchers(HttpMethod.DELETE,"/api/devices/*","/api/furniture/*","/api/rooms/*").hasRole("CHILD")
                .requestMatchers("/api/**").hasAnyRole("ELDER","CHILD")
                .anyRequest().denyAll())
            .httpBasic(Customizer.withDefaults());
        return http.build();
    }
}
