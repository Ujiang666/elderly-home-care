package com.elderlyhomecare.backend;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    @Bean PasswordEncoder passwordEncoder(){return new BCryptPasswordEncoder();}

    @Bean UserDetailsService users(PasswordEncoder encoder,
        @Value("${app.auth.elder-password}") String elderPassword,
        @Value("${app.auth.child-password}") String childPassword,
        @Value("${app.auth.simulator-password}") String simulatorPassword) {
        return new InMemoryUserDetailsManager(
            User.withUsername("elder").password(encoder.encode(elderPassword)).roles("ELDER").build(),
            User.withUsername("child").password(encoder.encode(childPassword)).roles("CHILD").build(),
            User.withUsername("simulator").password(encoder.encode(simulatorPassword)).roles("SIMULATOR").build());
    }

    @Bean SecurityFilterChain security(HttpSecurity http) throws Exception {
        http.csrf(csrf->csrf.disable())
            .cors(Customizer.withDefaults())
            .authorizeHttpRequests(auth->auth
                .requestMatchers("/api/health").permitAll()
                .requestMatchers(HttpMethod.OPTIONS,"/**").permitAll()
                .requestMatchers("/api/commands/pending","/api/commands/*/claim","/api/commands/*/report","/api/commands/*/timeout","/api/sensors/*/samples","/api/devices/*/online").hasRole("SIMULATOR")
                .requestMatchers(HttpMethod.PUT,"/api/environment").hasRole("SIMULATOR")
                .requestMatchers(HttpMethod.POST,"/api/rooms","/api/furniture-types","/api/device-types","/api/devices","/api/furniture","/api/rooms/*/furniture/import","/api/rooms/*/furniture/import.csv").hasRole("CHILD")
                .requestMatchers(HttpMethod.PUT,"/api/rooms/*/layout","/api/rooms/*/comfort","/api/furniture/*").hasRole("CHILD")
                .requestMatchers(HttpMethod.DELETE,"/api/furniture/*").hasRole("CHILD")
                .requestMatchers("/api/**").hasAnyRole("ELDER","CHILD")
                .anyRequest().denyAll())
            .httpBasic(Customizer.withDefaults());
        return http.build();
    }
}
