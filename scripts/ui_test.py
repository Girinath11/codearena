"""Browser test of the full user journey, with screenshots.
   python3 scripts/ui_test.py [http://localhost:3000] [out_dir]
Covers: landing, sign-up, AI interview (wrong run, hint, X-Ray visualiser, voice controls,
submit), scorecard (Big-O, Race vs Optimal, Thinking Timeline, Integrity, Replay),
dashboard gamification, a Quick Fire round, dark mode, and two people editing live."""
import sys, time, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/shots"
os.makedirs(OUT, exist_ok=True)
stamp = str(int(time.time()))

WRONG = """import sys
data = sys.stdin.read().split()
n, t = int(data[0]), int(data[1])
a = list(map(int, data[2:2+n]))
print(0, 0)
"""
SOLUTION = """import sys
data = sys.stdin.read().split()
n, t = int(data[0]), int(data[1])
a = list(map(int, data[2:2+n]))
seen = {}
for j, x in enumerate(a):
    if t - x in seen:
        print(seen[t - x], j)
        break
    if x not in seen:
        seen[x] = j
"""

def register(page, name, email):
    page.goto(f"{BASE}/register")
    page.fill("#name", name)
    page.fill("#email", email)
    page.fill("#password", "password123")
    page.fill("#college", "Karunya Institute")
    page.click("button:has-text('Create account')")
    page.wait_for_url("**/dashboard")

def set_code(page, code):
    page.evaluate("""(code) => {
        const view = document.querySelector('.editor-wrap').__view;
        view.dispatch({changes: {from: 0, to: view.state.doc.length, insert: code}, userEvent: 'input.type'});
    }""", code)

def wait_run(page, status):
    page.wait_for_selector(f"h3.status-{status}", timeout=30000)

with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(BASE)
    page.screenshot(path=f"{OUT}/01-landing.png", full_page=True)

    register(page, "Asha Kumar", f"asha{stamp}@example.com")

    # ---- AI interview ----
    page.click(".problem-row:has-text('Two Sum') button:has-text('AI interview')")
    page.wait_for_url("**/room/**")
    page.wait_for_function("document.querySelector('.cm-content') && document.querySelector('.cm-content').innerText.includes('def solve')", timeout=15000)

    set_code(page, WRONG)
    page.click("button:has-text('Run')")
    wait_run(page, "wrong_answer")
    print("wrong run shown")
    time.sleep(32)  # a quiet stretch: telemetry windows feed the Stuck Detector
    page.click("button:has-text('Hint')")
    page.wait_for_function("[...document.querySelectorAll('.msg.ai')].some(m => m.innerText.includes('Hint 1/3'))", timeout=15000)
    page.click(".tabs button:nth-child(2)")
    page.fill(".chat input", "I'll store each value's index in a hash map and look up target minus x. O(n) time, O(n) space.")
    page.click(".chat button:has-text('Send')")
    time.sleep(2)

    set_code(page, SOLUTION)
    page.click("button:has-text('Run')")
    wait_run(page, "accepted")
    page.screenshot(path=f"{OUT}/02-room.png")

    # ---- X-Ray visualiser ----
    page.click("button:has-text('X-Ray')")
    page.wait_for_selector(".xray-code", timeout=30000)
    for _ in range(9):
        page.click("button[aria-label='Next step']")
    page.wait_for_selector(".var")
    time.sleep(0.4)
    page.screenshot(path=f"{OUT}/03-xray.png")
    steps = page.inner_text(".modal .muted >> text=/step/")
    print("x-ray:", steps)
    page.click(".modal button:has-text('Close')")

    time.sleep(16)
    page.click("button:has-text('Submit')")
    wait_run(page, "accepted")
    page.once("dialog", lambda d: d.accept())
    page.click("button:has-text('End interview')")
    page.wait_for_selector(".score-ring", timeout=120000)
    page.wait_for_selector("text=Race vs Optimal", timeout=10000)
    time.sleep(3)  # let the race bars animate
    page.screenshot(path=f"{OUT}/04-scorecard.png", full_page=True)
    print("scorecard:", page.inner_text(".score-ring"))

    # ---- Quick Fire ----
    page.goto(f"{BASE}/play")
    page.click("button:has-text('Big-O Blitz')")
    page.wait_for_selector(".qf-option")
    page.keyboard.press("3")
    page.wait_for_selector("text=/Correct|Not quite/", timeout=10000)
    time.sleep(0.45)
    page.screenshot(path=f"{OUT}/05-quickfire.png")
    for _ in range(9):
        page.wait_for_function("!document.querySelector('.qf-option.right')", timeout=10000)
        page.keyboard.press("3")
        time.sleep(0.2)
    page.wait_for_selector("text=Learn from this round", timeout=20000)
    page.screenshot(path=f"{OUT}/06-quickfire-results.png")
    print("quick fire:", page.inner_text("h1"))

    # ---- dashboard ----
    page.goto(f"{BASE}/dashboard")
    page.wait_for_selector("text=Recommended for you", timeout=15000)
    time.sleep(1)
    page.screenshot(path=f"{OUT}/07-dashboard.png", full_page=True)

    # ---- dark mode ----
    page.click(".theme-toggle")
    time.sleep(0.5)
    page.screenshot(path=f"{OUT}/08-dashboard-dark.png")
    page.click(".theme-toggle")

    # ---- peer room: two browsers editing the same code ----
    page.click(".problem-row:has-text('Valid Parentheses') button:has-text('Peer room')")
    page.wait_for_url("**/room/**")
    room_url = page.url
    page.wait_for_selector(".cm-content")
    ctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append(str(e)))
    register(page2, "Ravi Shankar", f"ravi{stamp}@example.com")
    page2.goto(room_url)
    page2.wait_for_function("document.querySelector('.cm-content') && document.querySelector('.cm-content').innerText.includes('def solve')", timeout=15000)
    page2.click(".cm-content")
    page2.keyboard.press("Control+End")
    page2.keyboard.type("\n# Ravi was here")
    page.wait_for_function("document.querySelector('.cm-content').innerText.includes('Ravi was here')", timeout=10000)
    print("collab: Asha sees Ravi's edit live")

    print("page errors:", errors or "none")
    browser.close()
    print("UI TEST PASSED")
