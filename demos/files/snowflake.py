# Draws snowflakes with Tkinter. Change a number, then press F5 in IDLE.
import math, random
from Tkinter import *

SIZE = 480
DEPTH = 4


def side(points, x1, y1, x2, y2, depth):
    """One side of the Koch snowflake."""
    if depth == 0:
        points.extend((x1, y1))
        return
    dx, dy = (x2 - x1) / 3.0, (y2 - y1) / 3.0
    ax, ay, bx, by = x1 + dx, y1 + dy, x2 - dx, y2 - dy
    a = math.atan2(dy, dx) - math.pi / 3
    r = math.hypot(dx, dy)
    px, py = ax + r * math.cos(a), ay + r * math.sin(a)
    for p in ((x1, y1, ax, ay), (ax, ay, px, py), (px, py, bx, by), (bx, by, x2, y2)):
        side(points, *(p + (depth - 1,)))


def flake(x, y, r, turn):
    corners = [(x + r * math.cos(turn + k * 2 * math.pi / 3), y + r * math.sin(turn + k * 2 * math.pi / 3)) for k in range(3)]
    points = []
    for k in range(3):
        side(points, *(corners[k] + corners[(k + 1) % 3] + (DEPTH,)))
    return points


root = Tk()
root.title('Snowflakes')
root.geometry('+660+60')
canvas = Canvas(root, width=SIZE, height=SIZE, bg='#14204a', highlightthickness=0)
canvas.pack()
main = canvas.create_polygon(flake(SIZE / 2, SIZE / 2, 170, 0), fill='#dbe8ff', outline='white')
small = [[random.randrange(SIZE), random.randrange(-SIZE, SIZE), random.uniform(1, 3), canvas.create_text(0, 0, text='*', fill='#9fb6ee', font=('Arial', 16))] for _ in range(40)]
angle = [0.0]


def step():
    angle[0] += 0.02
    canvas.coords(main, *flake(SIZE / 2, SIZE / 2, 170, angle[0]))
    for s in small:
        s[1] += s[2]
        if s[1] > SIZE + 20:
            s[1] = -20
        canvas.coords(s[3], s[0] + 12 * math.sin(s[1] / 30.0), s[1])
    root.after(30, step)


step()
Label(root, text='Python and Tkinter, running in your browser').pack(pady=6)
root.mainloop()
