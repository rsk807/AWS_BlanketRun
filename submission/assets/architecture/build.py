"""Builds the BlanketRun AWS architecture diagram as one self-contained SVG.

Icons are the official AWS Architecture Icons (release 07/31/2026) in
../aws-icons, inlined so the SVG renders anywhere, including GitHub.

    python3 submission/assets/architecture/build.py

writes architecture.svg next to this script. Render the PNG from it with any
browser at 2x (see submission/README.md).
"""

import re
from pathlib import Path

HERE = Path(__file__).parent
ICONS = HERE.parent / "aws-icons"
W, H = 1900, 1250
FONT = "Helvetica Neue, Helvetica, Arial, sans-serif"
INK, INK2, INK3 = "#232F3E", "#4B5563", "#6B7280"

# Line styles, one per kind of flow (see the legend).
STYLE = {
    "sync": dict(color=INK, dash=None, label="Synchronous request (HTTPS)"),
    "data": dict(color="#2E73B8", dash=None, label="Database read / write"),
    "event": dict(color="#E7157B", dash="8 5", label="Asynchronous event or stream"),
    "sched": dict(color="#7D3CBF", dash="3 4", label="Scheduled invocation"),
    "notify": dict(color="#D13212", dash="10 4 2 4", label="Notification / alert"),
    "deploy": dict(color="#6B7280", dash="2 3", label="Deployment and access (CI)"),
}

out: list[str] = []


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def icon(name: str, x: float, y: float, size: float = 56) -> None:
    src = (ICONS / name).read_text()
    vb = re.search(r'viewBox="([^"]+)"', src).group(1)
    body = re.search(r"<svg[^>]*>(.*)</svg>", src, re.S).group(1)
    body = re.sub(r"<title>.*?</title>", "", body, flags=re.S)
    body = re.sub(r'\sid="[^"]*"', "", body)
    out.append(f'<svg x="{x}" y="{y}" width="{size}" height="{size}" viewBox="{vb}">{body}</svg>')


def text(x, y, s, size=13, weight=400, color=INK, anchor="middle", italic=False):
    st = ' font-style="italic"' if italic else ""
    out.append(
        f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" '
        f'fill="{color}" text-anchor="{anchor}"{st}>{esc(s)}</text>'
    )


def node(cx, top, name, title, lines=(), size=56):
    """An icon with its title and detail lines centred below it."""
    icon(name, cx - size / 2, top, size)
    y = top + size + 18
    text(cx, y, title, 13.5, 600)
    for ln in lines:
        y += 16
        text(cx, y, ln, 12, 400, INK2)


def panel(x, y, w, h, caption, color, fill):
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{color}" stroke-opacity=".55"/>')
    text(x + 12, y + 20, caption, 12.5, 700, color, "start")


def group(x, y, w, h, iconname, label, color, dash=None, fill="none"):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="{color}" stroke-width="1.5"{d}/>')
    if iconname:
        icon(iconname, x, y, 32)
        text(x + 40, y + 21, label, 14, 600, INK, "start")
    else:
        text(x + 12, y + 21, label, 14, 600, INK, "start")


def box(x, y, w, h, title, lines, iconname=None, dash=None, fill="#FFFFFF", stroke="#9CA3AF"):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}"{d}/>')
    tx = x + 12
    if iconname:
        icon(iconname, x + 10, y + 10, 40)
        tx = x + 58
    text(tx, y + 26, title, 13.5, 600, INK, "start")
    yy = y + 26
    for ln in lines:
        yy += 16
        text(tx, yy, ln, 12, 400, INK2, "start")


def arrow(points, kind, label=None, at=None, anchor="middle", both=False):
    st = STYLE[kind]
    pts = " ".join(f"{x},{y}" for x, y in points)
    d = f' stroke-dasharray="{st["dash"]}"' if st["dash"] else ""
    m = kind
    start = f' marker-start="url(#s-{m})"' if both else ""
    out.append(
        f'<polyline points="{pts}" fill="none" stroke="{st["color"]}" stroke-width="2"{d} '
        f'stroke-linejoin="round" marker-end="url(#e-{m})"{start}/>'
    )
    if label:
        lx, ly = at
        lines = label.split("\n")
        widths = [len(s) * 6.3 for s in lines]
        bw, bh = max(widths) + 10, 15 * len(lines) + 4
        bx = lx - bw / 2 if anchor == "middle" else (lx - 5 if anchor == "start" else lx - bw + 5)
        out.append(f'<rect x="{bx}" y="{ly - 12}" width="{bw}" height="{bh}" rx="3" fill="#FFFFFF" fill-opacity=".92"/>')
        for i, s in enumerate(lines):
            text(lx, ly + i * 15, s, 11.5, 500, st["color"], anchor)


# ------------------------------------------------------------------ canvas
out.append(f'<rect width="{W}" height="{H}" fill="#FFFFFF"/>')
defs = ["<defs>"]
for k, st in STYLE.items():
    c = st["color"]
    defs.append(
        f'<marker id="e-{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">'
        f'<path d="M0,0 L10,5 L0,10 z" fill="{c}"/></marker>'
        f'<marker id="s-{k}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto">'
        f'<path d="M10,0 L0,5 L10,10 z" fill="{c}"/></marker>'
    )
defs.append("</defs>")
out.append("".join(defs))

text(24, 38, "BlanketRun: AWS solution architecture", 22, 700, INK, "start")
text(24, 60, "Production deployment in ap-south-1 (Mumbai). Every service and flow shown is implemented in this repository (infra/, apps/api, apps/web).",
     13, 400, INK3, "start")

# ------------------------------------------------------------------ outside AWS, left
text(30, 98, "USERS AND CLIENTS (OUTSIDE AWS)", 11.5, 700, INK3, "start")
box(20, 110, 270, 104, "Relief team and visitors",
    ["Admin · centre manager · shelter", "manager · volunteer · viewer", "Signed-out visitors: demo only"],
    "Res_Users_48_Light.svg")
# Browser
out.append('<rect x="20" y="250" width="270" height="372" rx="6" fill="#F8FAFC" stroke="#9CA3AF"/>')
icon("Res_Client_48_Light.svg", 30, 260, 40)
text(78, 285, "Browser", 13.5, 600, INK, "start")
text(78, 301, "BlanketRun web app", 12, 400, INK2, "start")
for i, s in enumerate(["React 19 · TanStack Start (prerendered)", "Role dashboards · Leaflet map",
                       "3D village (React Three Fiber)", "Access token held in memory only",
                       "Session: httpOnly cookie (opaque id)"]):
    text(32, 330 + i * 16, s, 12, 400, INK2, "start")
out.append('<rect x="32" y="425" width="246" height="182" rx="6" fill="#FFF7ED" stroke="#C2410C" stroke-dasharray="5 4"/>')
text(44, 447, "Public demonstration", 13, 700, "#9A3412", "start")
for i, s in enumerate(["Illustrative dataset and simulation", "run entirely in the browser",
                       "Shown only after a confirmed", "sign-out · labelled on every page",
                       "No API calls · never mixed with", "live data · cleared on sign-in"]):
    text(44, 467 + i * 16, s, 12, 400, "#7C2D12", "start")
# Third-party, browser side
box(20, 660, 270, 112, "Third-party map services", ["OpenStreetMap tiles", "OSRM demo routing (planned", "routes; vans have no GPS)"],
    "Res_Internet-alt1_48_Light.svg", dash="5 4", fill="#F9FAFB")
# CI
box(20, 1060, 270, 120, "GitHub Actions (CI/CD)", ["fmt · lint · typecheck · test · build", "tofu plan on PRs · apply on main",
    "Web build → Amplify deploy"], "Res_Git-Repository_48_Light.svg", fill="#F9FAFB")

# ------------------------------------------------------------------ AWS cloud and region
group(312, 80, 1290, 1150, "AWS-Cloud-logo_32.svg", "AWS Cloud", INK)
group(330, 122, 1255, 1092, "Region_32.svg", "Region ap-south-1 (Mumbai)", "#00A4A6", dash="7 5")

C1, C2, C3, C4, C5 = 455, 690, 955, 1170, 1420
P = dict(  # caption colour, fill
    pres=("#BE123C", "#FFF5F7"), ident=("#B91C1C", "#FEF2F2"), app=("#C2410C", "#FFF8F1"),
    data=("#1D4ED8", "#F3F7FF"), sched=("#7E22CE", "#FAF5FF"), rt=("#BE185D", "#FDF2F8"),
    ops=("#374151", "#F6F7F9"),
)
panel(345, 165, 225, 190, "1 · PRESENTATION", *P["pres"])
panel(580, 165, 225, 190, "2 · IDENTITY AND ACCESS", *P["ident"])
panel(345, 370, 460, 450, "3 · API AND APPLICATION", *P["app"])
panel(815, 165, 470, 655, "4 · PERSISTENCE AND CONSISTENCY", *P["data"])
panel(1295, 165, 275, 865, "6 · REALTIME AND NOTIFICATION", *P["rt"])
panel(345, 835, 940, 195, "5 · SCHEDULED PROCESSING", *P["sched"])
panel(345, 1045, 1225, 155, "7 · SECURITY, DEPLOYMENT AND OBSERVABILITY", *P["ops"])

R1, R2, R3, R4 = 198, 420, 640, 868
node(C1, R1, "Arch_AWS-Amplify_48.svg", "AWS Amplify Hosting", ["Prerendered app on CDN", "Custom domain + managed TLS"])
node(C2, R1, "Arch_Amazon-Cognito_48.svg", "Amazon Cognito", ["User pool · 5 role groups", "Invite-only · TOTP for admins"])
node(C1, 540, "Arch_Amazon-API-Gateway_48.svg", "Amazon API Gateway", ["HTTP API · custom domain", "/auth: CSRF + origin, 5 rps", "/v1: Cognito JWT authorizer", "Stage limit 25 rps, burst 50"])
node(C2, R2, "Arch_AWS-Lambda_48.svg", "auth-api (Lambda)", ["Sign-in · MFA · refresh", "Sign-out · access requests"])
node(C2, R3, "Arch_AWS-Lambda_48.svg", "http-api (Lambda)", ["Donations · intake · stock", "Claims · pickup · delivery", "Vans · shelters · demand", "Users · places · audit"])
node(C3, R2, "Arch_Amazon-DynamoDB_48.svg", "Amazon DynamoDB", ["Single table · on demand", "Conditional transactions", "Versions · idempotency", "Audit log (400 days)", "PITR 35 d · deletion guard"])
node(C4, R2, "Res_Amazon-DynamoDB_Stream_48.svg", "DynamoDB Stream", ["Committed changes only", "(new and old images)"])
node(C5, R1, "Arch_AWS-AppSync_48.svg", "AWS AppSync Events", ["Namespace: village", "Subscribe: Cognito token", "Publish: IAM only"])
node(C5, R2, "Arch_AWS-Lambda_48.svg", "events-publisher", ["Allowlisted fields, no PII", "Retries ×10, bisects batch"])
node(C5, R3, "Arch_Amazon-Simple-Queue-Service_48.svg", "Amazon SQS", ["Dead-letter queue", "Failed batches, 14 days"])
node(C5, R4, "Arch_Amazon-Simple-Notification-Service_48.svg", "Amazon SNS", ["ops-alerts topic", "Email subscribers"])
node(C1, R4, "Arch_Amazon-EventBridge_48.svg", "EventBridge Scheduler", ["Hourly at :05 (IST)", "Every minute"])
node(C2, R4, "Arch_AWS-Lambda_48.svg", "release-expired-holds", ["Returns stock from", "expired 15-minute holds"])
node(C3, R4, "Arch_AWS-Lambda_48.svg", "cold-wave-scheduled", ["Forecast → tonight's need", "Lease lock + fencing token"])
node(C1 - 20, 1075, "Arch_AWS-Identity-and-Access-Management_48.svg", "AWS IAM", ["Role per function", "GitHub OIDC roles"], 48)
node(C2 + 10, 1075, "Arch_AWS-Certificate-Manager_48.svg", "AWS Certificate Manager", ["TLS for the API", "custom domain"], 48)
node(C4 + 40, 1075, "Arch_Amazon-CloudWatch_48.svg", "Amazon CloudWatch", ["Logs (14 days), no IPs", "10 alarms → SNS"], 48)
node(C3 + 20, 1075, "Arch_Amazon-Simple-Storage-Service_48.svg", "Amazon S3", ["OpenTofu state", "Private · versioned · encrypted"], 48)
text(C5, 1100, "Infrastructure as code:", 12, 600, INK2)
text(C5, 1116, "OpenTofu in infra/,", 12, 400, INK2)
text(C5, 1132, "applied by CI on merge", 12, 400, INK2)

# ------------------------------------------------------------------ outside AWS, right
text(1622, 98, "EXTERNAL (OUTSIDE AWS)", 11.5, 700, INK3, "start")
box(1618, 812, 262, 92, "Open-Meteo forecast API", ["HTTPS, no key · one call per", "shelter location per hour"], "Res_Internet-alt1_48_Light.svg", dash="5 4", fill="#F9FAFB")
box(1618, 930, 262, 80, "Operations team (email)", ["Alarm and cold-wave alerts"], "Res_Email_48_Light.svg", fill="#F9FAFB")

# legend
lx, ly = 1618, 1040
out.append(f'<rect x="{lx}" y="{ly}" width="262" height="190" rx="6" fill="#FFFFFF" stroke="#D1D5DB"/>')
text(lx + 12, ly + 22, "Legend", 13, 700, INK, "start")
for i, k in enumerate(STYLE):
    y = ly + 46 + i * 24
    st = STYLE[k]
    d = f' stroke-dasharray="{st["dash"]}"' if st["dash"] else ""
    out.append(f'<line x1="{lx + 12}" y1="{y - 4}" x2="{lx + 52}" y2="{y - 4}" stroke="{st["color"]}" stroke-width="2"{d} marker-end="url(#e-{k})"/>')
    text(lx + 62, y, st["label"], 11.5, 400, INK2, "start")

# ------------------------------------------------------------------ flows
# users use the browser
arrow([(155, 214), (155, 248)], "sync")
# browser → Amplify: static pages
arrow([(290, 290), (330, 290), (330, R1 + 28), (C1 - 30, R1 + 28)], "sync", "static pages", (338, R1 + 14), "start")
# browser → API Gateway
arrow([(290, 568), (C1 - 30, 568)], "sync", "/auth · /v1", (298, 558), "start")
# browser → third-party map services
arrow([(155, 622), (155, 658)], "sync", "tiles · routes", (165, 644), "start")
# API Gateway → Lambdas
arrow([(C1 + 30, 560), (575, 560), (575, R2 + 28), (C2 - 30, R2 + 28)], "sync", "/auth", (585, R2 + 18), "start")
arrow([(575, 560), (575, R3 + 28), (C2 - 30, R3 + 28)], "sync", "/v1", (585, R3 + 18), "start")
# auth-api → Cognito
arrow([(C2, R2 - 2), (C2, 326)], "sync", "InitiateAuth · MFA · refresh", (C2 + 8, 352), "start")
# http-api → Cognito admin API (invitations)
arrow([(C2 + 30, R3 + 10), (792, R3 + 10), (792, R1 + 28), (C2 + 30, R1 + 28)], "sync")
text(785, 588, "Cognito admin API", 11, 500, INK2, "end")
text(785, 602, "(invitations)", 11, 500, INK2, "end")
# Lambdas ↔ DynamoDB
arrow([(C2 + 30, R2 + 20), (C3 - 30, R2 + 20)], "data", "sessions · profiles", (860, R2 + 10), "middle", both=True)
arrow([(C2 + 30, R3 + 40), (828, R3 + 40), (828, R2 + 40), (C3 - 30, R2 + 40)], "data", None, None, both=True)
text(838, 618, "transactions with conditions", 11.5, 500, "#2E73B8", "start")
# scheduled jobs
arrow([(C1 + 30, R4 + 28), (C2 - 30, R4 + 28)], "sched", "every minute", (C1 + 117, R4 + 18))
arrow([(C1, 982), (C1, 1018), (C3, 1018), (C3, 984)], "sched", "hourly at :05", (C2 + 10, 1022))
arrow([(C2 + 30, R4 + 18), (842, R4 + 18), (842, R2 + 52), (C3 - 30, R2 + 52)], "data")
arrow([(C3, R4 - 2), (C3, 790), (842, 790)], "data")
text(852, 806, "release holds · write needs and run records", 11.5, 500, "#2E73B8", "start")
# cold-wave → Open-Meteo, → SNS
arrow([(C3 + 30, R4 + 6), (1100, R4 + 6), (1100, 826), (1618, 826)], "sync", "forecast (HTTPS)", (1460, 818))
arrow([(C3 + 30, R4 + 26), (C5 - 30, R4 + 26)], "notify", "cold-wave alert", (1170, R4 + 44))
# stream → publisher → AppSync → browser; failed batches → SQS
arrow([(C3 + 30, R2 + 28), (C4 - 30, R2 + 28)], "event", "stream", (C3 + 108, R2 + 18))
arrow([(C4 + 30, R2 + 28), (C5 - 30, R2 + 28)], "event", "batches", (C4 + 118, R2 + 18))
arrow([(C5, R2 - 2), (C5, 326)], "event", "publish (IAM)", (C5 + 8, 360), "start")
arrow([(C5 + 30, R1 + 20), (1560, R1 + 20), (1560, 156), (300, 156), (300, 232), (240, 232), (240, 248)], "event",
      "live change events over WebSocket (subscribed with the Cognito token)", (930, 160))
arrow([(C5 + 34, R2 + 50), (1545, R2 + 50), (1545, R3 + 28), (C5 + 30, R3 + 28)], "event", "on failure", (1520, 560), "middle")
# SNS → email; CloudWatch alarms → SNS
arrow([(C5 + 30, R4 + 20), (1600, R4 + 20), (1600, 970), (1618, 970)], "notify")
arrow([(C4 + 64, 1099), (1270, 1099), (1270, R4 + 46), (C5 - 30, R4 + 46)], "notify", "alarms", (1235, R4 + 92))
# CI → IAM roles through OIDC
arrow([(290, 1120), (C1 - 46, 1120)], "deploy", "OIDC", (340, 1110))

svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">' + "".join(out) + "</svg>\n"
(HERE / "architecture.svg").write_text(svg)
print("wrote", HERE / "architecture.svg", len(svg) // 1024, "KiB")
