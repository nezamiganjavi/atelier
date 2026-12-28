"""Draws the knitted cloth of coloured notes (theme "Default") as one seamless tile: light and shade only, on a
transparent ground, so it lies over any note colour. Usage: python3 knit.py out.webp   (numpy, scipy, pillow)"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

P, Q = 20, 14          # one stitch, in pixels of the tile (drawn at twice its size on screen: 10 by 7)
COLS, ROWS, K = 12, 16, 3
W, H = COLS * P, ROWS * Q
rng = np.random.default_rng(4)


def noise(sigma):
    n = gaussian_filter(rng.normal(size=(H * K, W * K)), sigma * K, mode="wrap")
    return n / n.std()


Y, X = np.mgrid[0 : H * K, 0 : W * K] / K
X = X + 0.55 * noise(26) + 0.25 * noise(9)
Y = Y + 0.55 * noise(20)
col = np.floor(X / P).astype(int)
u = X / P - col - 0.5
v = (Y - 0.92 * P * (0.5 - np.abs(u))) / Q
row = np.floor(v).astype(int)
f = v - row - 0.5
s = np.abs(u) * 2
jit = rng.normal(size=(ROWS, COLS * 2))[row % ROWS, (col * 2 + (u > 0)) % (COLS * 2)]
leg = np.sqrt(np.clip(1 - (f * 2.02) ** 2, 0, 1)) * np.sqrt(np.clip(1 - ((s - 0.5) / 0.565) ** 2, 0, 1))
ply = np.sin(2 * np.pi * (f + 1.55 * s + 0.13 * jit)) * leg
fib = gaussian_filter(rng.normal(size=(H * K, W * K)), (0.35 * K, 0.9 * K), mode="wrap")
fib /= fib.std()
o = (leg - leg.mean()) + 0.11 * ply + 0.055 * fib * leg + 0.1 * jit * leg - 0.16 * f * leg
o = o.reshape(H, K, W, K).mean((1, 3))
o -= o.mean()

rgba = np.zeros((H, W, 4), np.uint8)
rgba[..., :3] = np.where(o > 0, 255, 0)[..., None]
rgba[..., 3] = np.clip(np.where(o > 0, o * 0.30, -o * 0.17) * 255, 0, 255)
Image.fromarray(rgba).save(sys.argv[1], quality=1, alpha_quality=32, method=6)
