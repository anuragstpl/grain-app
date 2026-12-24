# Grain's icon: a frame of 35 mm film with a warm sunset in it.
import cairosvg

BG = "#120f0c"

def art(scale=1.0, mono=False):
    # Content centred on 512,512, drawn at `scale` (1.0 fills the full icon).
    s = scale
    def X(v): return 512 + (v - 512) * s
    W = lambda v: v * s
    film = "#ffffff" if mono else "#2b241c"
    hole = "#ffffff" if mono else "#f1ece2"
    parts = []
    # film strip
    if mono:
        # mono layer: holes and frame outline only (white on transparent)
        pass
    else:
        parts.append(f'<rect x="{X(132)}" y="{X(272)}" width="{W(760)}" height="{W(480)}" rx="{W(40)}" fill="{film}"/>')
    # sprocket holes
    for i in range(6):
        x = 132 + 36 + i * 124
        for y in (300, 676):
            parts.append(f'<rect x="{X(x)}" y="{X(y)}" width="{W(64)}" height="{W(48)}" rx="{W(12)}" fill="{hole}"/>')
    # frame window with a sunset
    fx, fy, fw, fh = 176, 372, 672, 280
    if mono:
        parts.append(f'<rect x="{X(fx)}" y="{X(fy)}" width="{W(fw)}" height="{W(fh)}" rx="{W(20)}" fill="#ffffff"/>')
    else:
        parts.append(f'<rect x="{X(fx)}" y="{X(fy)}" width="{W(fw)}" height="{W(fh)}" rx="{W(20)}" fill="url(#sky)"/>')
        parts.append(f'<clipPath id="win"><rect x="{X(fx)}" y="{X(fy)}" width="{W(fw)}" height="{W(fh)}" rx="{W(20)}"/></clipPath>')
        parts.append(f'<g clip-path="url(#win)"><circle cx="{X(560)}" cy="{X(560)}" r="{W(86)}" fill="#fff4d6"/>'
                     f'<rect x="{X(fx)}" y="{X(574)}" width="{W(fw)}" height="{W(90)}" fill="#7a2f14" opacity="0.92"/>'
                     f'<circle cx="{X(250)}" cy="{X(430)}" r="{W(150)}" fill="#ff5a3c" opacity="0.35"/></g>')
    defs = ('<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">'
            '<stop offset="0" stop-color="#ff9a2e"/><stop offset="0.7" stop-color="#ff6a2a"/>'
            '<stop offset="1" stop-color="#d9431f"/></linearGradient></defs>')
    return defs + "".join(parts)

def svg(body, bg=None):
    b = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{b}{body}</svg>'

files = {
    "icon.svg": svg(art(1.0), BG),
    "icon-fg.svg": svg(art(0.74)),
    "icon-bg.svg": svg("", BG),
    "icon-mono.svg": svg(art(0.74, mono=True)),
}
for name, content in files.items():
    open(name, "w").write(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=name.replace(".svg", ".png"), output_width=1024, output_height=1024)
cairosvg.svg2png(bytestring=files["icon.svg"].encode(), write_to="play-icon-512.png", output_width=512, output_height=512)
print("ok")
