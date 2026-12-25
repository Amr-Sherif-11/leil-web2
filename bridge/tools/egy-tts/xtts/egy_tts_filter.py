"""فلتر تحسين الصوت لصوت ليل المصري — numpy خالص، من غير ffmpeg ولا أي برنامج خارجي.

السلسلة: highpass 80Hz -> de-esser -> compressor 2:1 -> ضبط مستوى -> high-shelf خفيف.
كل الدوال بتشتغل على numpy float32 أحادي القناة.
"""
import numpy as np


def _biquad(x, b, a):
    b = np.asarray(b, float) / a[0]
    a = np.asarray(a, float) / a[0]
    y = np.zeros_like(x, dtype=np.float64)
    x1 = x2 = y1 = y2 = 0.0
    for i, v in enumerate(x):
        out = b[0] * v + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2
        x2, x1 = x1, v
        y2, y1 = y1, out
        y[i] = out
    return y.astype(np.float32)


def highpass(x, sr, f0=80.0, q=0.707):
    w0 = 2 * np.pi * f0 / sr
    alpha = np.sin(w0) / (2 * q)
    cw = np.cos(w0)
    b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
    a = [1 + alpha, -2 * cw, 1 - alpha]
    return _biquad(x, b, a)


def high_shelf(x, sr, f0=4000.0, gain_db=-3.0, q=0.707):
    A = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * f0 / sr
    alpha = np.sin(w0) / (2 * q)
    cw = np.cos(w0)
    sq = 2 * np.sqrt(A) * alpha
    b = [A * ((A + 1) + (A - 1) * cw + sq), -2 * A * ((A - 1) + (A + 1) * cw),
         A * ((A + 1) + (A - 1) * cw - sq)]
    a = [(A + 1) - (A - 1) * cw + sq, 2 * ((A - 1) - (A + 1) * cw),
         (A + 1) - (A - 1) * cw - sq]
    return _biquad(x, b, a)


def deesser(x, sr, f_lo=4000.0, f_hi=9000.0, reduction=0.5):
    """يخفّض حدة حروف السين/الشين: يشتغل على نطاق ٤–٩ كيلو ويكتمه لما طاقته تطلع فوق المعدل."""
    n = len(x)
    if n < 1024:
        return x
    win = 1024
    hop = 256
    out = np.zeros(n + win, dtype=np.float32)
    w = np.hanning(win).astype(np.float32)
    freqs = np.fft.rfftfreq(win, 1 / sr)
    band = (freqs >= f_lo) & (freqs <= f_hi)
    if not band.any():
        return x
    gains = []
    for start in range(0, n - win + 1, hop):
        seg = x[start:start + win] * w
        spec = np.fft.rfft(seg)
        energy = np.abs(spec[band]).mean()
        gains.append(energy)
    if not gains:
        return x
    ref = np.percentile(gains, 70) + 1e-9
    idx = 0
    for start in range(0, n - win + 1, hop):
        seg = x[start:start + win] * w
        spec = np.fft.rfft(seg)
        g = 1.0
        if gains[idx] > ref * 1.2:
            g = max(1.0 - reduction, ref * 1.2 / gains[idx])
        spec[band] *= g
        out[start:start + win] += np.fft.irfft(spec).astype(np.float32) * w
        idx += 1
    # إعادة بناء بتداخل هانّ (hop = win/4) => قسمة على مجموع الأوزان
    weight = np.zeros(n + win, dtype=np.float32)
    for start in range(0, n - win + 1, hop):
        weight[start:start + win] += w ** 2
    weight[weight < 1e-6] = 1.0
    return (out / weight)[:n]


def compressor(x, sr, ratio=2.0, threshold_db=-18.0, attack_ms=10.0, release_ms=200.0):
    """كومبريشن بسيط بنسبة ٢:١ على مستوى المقاطع (RMS envelope)."""
    frame = max(int(0.01 * sr), 64)
    env = np.sqrt(np.convolve(x ** 2, np.ones(frame) / frame, mode="same") + 1e-12)
    db = 20 * np.log10(env + 1e-9)
    over = np.maximum(db - threshold_db, 0.0)
    gain_db = -over * (1.0 - 1.0 / ratio)
    a_att = np.exp(-1.0 / (attack_ms / 1000.0 * sr / frame))
    a_rel = np.exp(-1.0 / (release_ms / 1000.0 * sr / frame))
    g = np.zeros_like(gain_db)
    prev = 0.0
    for i, target in enumerate(gain_db):
        coeff = a_att if target < prev else a_rel
        prev = coeff * prev + (1 - coeff) * target
        g[i] = prev
    return (x * (10 ** (g / 20.0))).astype(np.float32)


def normalize(x, peak=0.84, target_rms=0.12):
    rms = float(np.sqrt((x ** 2).mean())) + 1e-9
    y = x * (target_rms / rms)
    m = float(np.max(np.abs(y))) + 1e-9
    if m > peak:
        y = y * (peak / m)
    return y.astype(np.float32)


def enhance(x, sr):
    """السلسلة كاملة. بترجع إشارة بنفس الطول ومستوى مضبوط."""
    y = np.asarray(x, np.float32)
    y = highpass(y, sr, 80.0)
    y = deesser(y, sr)
    y = compressor(y, sr, ratio=2.0, threshold_db=-18.0)
    y = normalize(y)
    y = high_shelf(y, sr, 4000.0, -3.0)
    y = normalize(y)
    return y
