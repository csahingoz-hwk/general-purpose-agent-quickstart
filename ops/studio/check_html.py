#!/usr/bin/env python3
"""Offline standalone HTML quality gate. Run inside the isolated studio VM."""
import argparse
import hashlib
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

VIEWPORTS = ((390, 844), (1440, 900))
MAX_BYTES = 2_000_000


def audit(source: Path, evidence: Path, chromium: str | None = None) -> dict:
    source = source.resolve(strict=True)
    if not source.is_file() or source.suffix.lower() not in {'.html', '.htm'}:
        raise ValueError('Expected a standalone HTML file')
    if source.stat().st_size > MAX_BYTES:
        raise ValueError('HTML exceeds the 2 MB audit limit')
    raw = source.read_bytes()
    html = raw.decode('utf-8')
    evidence.mkdir(parents=True, exist_ok=False)
    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=chromium, headless=True)
        try:
            for width, height in VIEWPORTS:
                issues = []
                context = browser.new_context(viewport={'width': width, 'height': height},
                                              service_workers='block', accept_downloads=False, offline=True)
                try:
                    # The gate is for portable, self-contained pages only. No live data or secrets.
                    def block_request(route):
                        issues.append('External resource blocked')
                        route.abort()
                    context.route('**/*', block_request)
                    page = context.new_page()
                    page.on('pageerror', lambda error: issues.append('JavaScript exception: ' + str(error)[:250]))
                    page.on('console', lambda msg: issues.append('Console error: ' + msg.text[:250]) if msg.type == 'error' else None)
                    page.set_content(html, wait_until='load', timeout=10000)
                    page.wait_for_timeout(300)
                    metrics = page.evaluate('''() => {
                        const root = document.documentElement;
                        // innerText falls back to hidden text when called on a non-rendered element.
                        const renderedText = root.checkVisibility() ? root.innerText : '';
                        return {
                            title: document.title.trim(),
                            textLength: renderedText.trim().length,
                            viewport: innerWidth,
                            documentWidth: root.scrollWidth,
                            brokenImages: [...document.images].filter(i => !i.complete || !i.naturalWidth).length
                        };
                    }''')
                    if not metrics['title']:
                        issues.append('Missing document title')
                    if not metrics['textLength']:
                        issues.append('No visible body text')
                    if metrics['documentWidth'] > width + 2:
                        issues.append('Horizontal overflow')
                    if metrics['brokenImages']:
                        issues.append('Broken or unloaded images')
                    screenshot = evidence / f'{width}x{height}.png'
                    page.screenshot(path=str(screenshot), timeout=10000, animations='disabled')
                    results.append({'viewport': [width, height], 'metrics': metrics,
                                    'issues': list(dict.fromkeys(issues)), 'screenshot': screenshot.name})
                finally:
                    context.close()
        finally:
            browser.close()
    report = {'passed': all(not r['issues'] for r in results),
              'sha256': hashlib.sha256(raw).hexdigest(), 'viewports': results,
              'limitations': 'Structural and runtime checks only; visual review and task-specific interactions remain mandatory.'}
    (evidence / 'report.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html', type=Path)
    parser.add_argument('evidence', type=Path, help='New directory for screenshots and JSON report')
    parser.add_argument('--chromium', help='Optional installed Chromium executable')
    args = parser.parse_args()
    result = audit(args.html, args.evidence, args.chromium)
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result['passed'] else 1)
