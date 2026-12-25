"""تنعيم الناتج: خفض حدة الترددات العالية + ضبط المستوى (من غير أي مكتبة خارجية)."""
import numpy as np


def high_shelf(x, sr, f0=4000.0, gain_db=-3.0, q=0.707):
    """RBJ high-shelf biquad — يخفّض ما فوق f0 بعدد الديسيبل المطلوب."""
    A = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * f0 / sr
    alpha = np.sin(w0) / (2 * q)
    cw = np.cos(w0)
    sq = 2 * np.sqrt(A) * alpha
    b0 = A * ((A + 1) + (A - 1) * cw + sq)
    b1 = -2 * A * ((A - 1) + (A + 1) * cw)
    b2 = A * ((A + 1) + (A - 1) * cw - sq)
    a0 = (A + 1) - (A - 1) * cw + sq
    a1 = 2 * ((A - 1) - (A + 1) * cw)
    a2 = (A + 1) - (A - 1) * cw - sq
    b = np.array([b0, b1, b2]) / a0
    a = np.array([1.0, a1 / a0, a2 / a0])
    y = np.zeros_like(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, v in enumerate(x):
        out = b[0] * v + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2
        x2, x1 = x1, v
        y2, y1 = y1, out
        y[i] = out
    return y


def soften(x, sr, gain_db=-3.0, peak=0.84):
    y = high_shelf(np.asarray(x, np.float32), sr, gain_db=gain_db)
    m = float(np.max(np.abs(y))) or 1.0
    return (y / m * peak).astype(np.float32)
