package com.rullo.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class SensorStateTest {
    private static int u16(byte[] b, int o) { return (b[o] & 0xFF) | ((b[o + 1] & 0xFF) << 8); }
    private static long u32(byte[] b, int o) { return (u16(b, o) & 0xFFFFL) | ((long) u16(b, o + 2) << 16); }

    @Test public void formatoPotenza() {
        SensorState s = new SensorState();
        s.advance(1, 150, 90, 30);
        byte[] b = s.powerMeasurement();
        assertEquals(14, b.length);
        assertEquals(0x0030, u16(b, 0));
        assertEquals(150, u16(b, 2));
    }

    @Test public void formatoCsc() {
        SensorState s = new SensorState();
        s.advance(1, 100, 90, 30);
        byte[] b = s.cscMeasurement();
        assertEquals(11, b.length);
        assertEquals(3, b[0]);
    }

    /** L'orologio calcola la cadenza da giri e tempo: 90 rpm costanti devono tornare 90 rpm, non 60 o 120. */
    @Test public void cadenzaRicostruitaDaiDelta() {
        SensorState s = new SensorState();
        s.advance(1, 120, 90, 30);
        byte[] a = s.cscMeasurement();
        for (int i = 0; i < 20; i++) s.advance(1, 120, 90, 30);
        byte[] z = s.cscMeasurement();
        double revs = (u16(z, 7) - u16(a, 7)) & 0xFFFF;
        double sec = ((u16(z, 9) - u16(a, 9)) & 0xFFFF) / 1024.0;
        assertEquals(90.0, revs / sec * 60.0, 1.5);
    }

    @Test public void velocitaRicostruitaDaiDelta() {
        SensorState s = new SensorState();
        s.advance(1, 120, 90, 36);   // 36 km/h = 10 m/s
        byte[] a = s.cscMeasurement();
        for (int i = 0; i < 20; i++) s.advance(1, 120, 90, 36);
        byte[] z = s.cscMeasurement();
        double revs = (u32(z, 1) - u32(a, 1));
        double sec = ((u16(z, 5) - u16(a, 5)) & 0xFFFF) / 1024.0;
        assertEquals(10.0, revs * SensorState.WHEEL_M / sec, 0.3);
    }

    @Test public void fermoNonFaGirare() {
        SensorState s = new SensorState();
        s.advance(1, 0, 0, 0);
        s.advance(1, 0, 0, 0);
        byte[] b = s.cscMeasurement();
        assertEquals(0, u32(b, 1));
        assertEquals(0, u16(b, 7));
    }

    @Test public void potenzaNegativaDiventaZero() {
        SensorState s = new SensorState();
        s.advance(1, -5, 0, 0);
        assertEquals(0, u16(s.powerMeasurement(), 2));
    }

    @Test public void contatoreSiAvvolgeSenzaErrori() {
        SensorState s = new SensorState();
        for (int i = 0; i < 800; i++) s.advance(1, 100, 120, 25);   // oltre 65536 mezzi giri di tempo: i campi sono a 16 bit
        byte[] b = s.cscMeasurement();
        assertTrue(u16(b, 7) > 0);
        assertTrue(u16(b, 9) >= 0 && u16(b, 9) <= 0xFFFF);
    }

    @Test public void caratteristicheFisse() {
        assertEquals(4, SensorState.powerFeature().length);
        assertEquals(2, SensorState.cscFeature().length);
        assertEquals(13, SensorState.location()[0]);
    }
}
