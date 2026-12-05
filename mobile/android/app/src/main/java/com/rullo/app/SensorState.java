package com.rullo.app;

/**
 * Contatori cumulativi richiesti dai profili Bluetooth "Cycling Power" e "Cycling Speed and Cadence".
 * L'orologio ricava cadenza e velocità dalle DIFFERENZE tra due misure (giri e istante dell'ultimo giro),
 * quindi i giri vanno accumulati e l'istante dell'ultimo giro va interpolato, non preso "adesso".
 * Classe senza dipendenze da Android, così si prova con i test JUnit sul computer.
 */
final class SensorState {
    /** Circonferenza della ruota virtuale: 700x25c, 2,105 m. */
    static final double WHEEL_M = 2.105;

    private long wheelRevs, crankRevs;
    private double wheelAcc, crankAcc;
    private double wheelEvt, crankEvt;   // secondi
    private double t;                    // secondi
    private int power;

    synchronized void advance(double dt, int powerW, double cadenceRpm, double speedKmh) {
        if (dt < 0) dt = 0;
        power = Math.max(0, powerW);
        double crankRate = Math.max(0, cadenceRpm) / 60.0;
        double wheelRate = Math.max(0, speedKmh) / 3.6 / WHEEL_M;
        double prev = crankAcc;
        crankAcc += crankRate * dt;
        long n = (long) Math.floor(crankAcc);
        if (n > crankRevs) { crankEvt = t + (n - prev) / crankRate; crankRevs = n; }
        prev = wheelAcc;
        wheelAcc += wheelRate * dt;
        n = (long) Math.floor(wheelAcc);
        if (n > wheelRevs) { wheelEvt = t + (n - prev) / wheelRate; wheelRevs = n; }
        t += dt;
    }

    private static void u16(byte[] b, int o, long v) { b[o] = (byte) v; b[o + 1] = (byte) (v >> 8); }
    private static void u32(byte[] b, int o, long v) { u16(b, o, v); u16(b, o + 2, v >> 16); }
    private static long ticks(double seconds, int perSecond) { return (long) Math.floor(seconds * perSecond) & 0xFFFFL; }

    /** Cycling Power Measurement (0x2A63): flags 0x0030 = giri ruota + giri pedivella presenti. 14 byte. */
    synchronized byte[] powerMeasurement() {
        byte[] b = new byte[14];
        u16(b, 0, 0x0030);
        u16(b, 2, power);
        u32(b, 4, wheelRevs & 0xFFFFFFFFL);
        u16(b, 8, ticks(wheelEvt, 2048));
        u16(b, 10, crankRevs & 0xFFFFL);
        u16(b, 12, ticks(crankEvt, 1024));
        return b;
    }

    /** CSC Measurement (0x2A5B): flags 0x03 = ruota + pedivella. 11 byte. */
    synchronized byte[] cscMeasurement() {
        byte[] b = new byte[11];
        b[0] = 0x03;
        u32(b, 1, wheelRevs & 0xFFFFFFFFL);
        u16(b, 5, ticks(wheelEvt, 1024));
        u16(b, 7, crankRevs & 0xFFFFL);
        u16(b, 9, ticks(crankEvt, 1024));
        return b;
    }

    /** Cycling Power Feature (0x2A65): bit 2 = dati ruota, bit 3 = dati pedivella. */
    static byte[] powerFeature() { byte[] b = new byte[4]; u32(b, 0, (1L << 2) | (1L << 3)); return b; }
    /** CSC Feature (0x2A5C): bit 0 = ruota, bit 1 = pedivella. */
    static byte[] cscFeature() { byte[] b = new byte[2]; u16(b, 0, 0x0003); return b; }
    /** Sensor Location (0x2A5D): 13 = mozzo posteriore (come un rullo). */
    static byte[] location() { return new byte[]{13}; }
}
