package com.elderlyhomecare.backend;

import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
public class CommandScheduler {
    private final CareService care;
    public CommandScheduler(CareService care){this.care=care;}
    @Scheduled(fixedDelay=5000)
    public void expire(){care.expireCommands();}
}
