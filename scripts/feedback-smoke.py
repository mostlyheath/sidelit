"""Read-only product UX probes against the disposable packaged test app."""
import base64, json, os, signal, subprocess, tempfile, time, urllib.request
from pathlib import Path

from desktop_app import _pids, isolated_app
from focus_guard import FocusGuard

ROOT = Path(__file__).resolve().parent.parent
BINARY = Path(os.environ['SIDELIT_TEST_BINARY'])
OUT = ROOT / 'test-results/ux-review'
OUT.mkdir(parents=True, exist_ok=True)
def req(path, body=None):
    r = urllib.request.Request('http://127.0.0.1:4445' + path, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(r, timeout=15) as f:
        v = json.load(f)['value']
    assert not isinstance(v, dict) or 'error' not in v, v
    return v

def wait(fn, what=''):
    for _ in range(100):
        try:
            if fn(): return
        except (OSError, AssertionError): pass
        time.sleep(.1)
    raise AssertionError('Timed out ' + (what() if callable(what) else what))

def launch(path):
    subprocess.run([str(BINARY), str(path)], check=True, capture_output=True, timeout=20)

report = {}
with isolated_app(BINARY) as identifier:
    with tempfile.TemporaryDirectory(prefix='sidelit-ux-') as folder:
        folder = Path(folder).resolve()
        document = folder / 'reading.md'
        original = '# Reading and asking\n\nThis passage deserves a closer explanation.\n\n## Another section\n\nKeep my request while I keep reading.\n'
        document.write_text(original)
        guard = FocusGuard(BINARY)
        launch(folder)
        launch(document)
        wait(lambda: req('/status')['ready'])
        session = req('/session', {'capabilities': {}})['sessionId']
        def js(script, *args):
            return req(f'/session/{session}/execute/sync', {'script': script, 'args': list(args)})
        def input_text(value):
            js('const el=document.querySelector(".feedback-panel textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,arguments[0]);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))', value)
        def feedback():
            js('document.querySelector(".feedback-button").click()')
            wait(lambda: js('return document.querySelector(".feedback-panel")?.hidden === false'))
        wait(lambda: js('return !!document.querySelector(".ProseMirror p")'))
        req(f'/session/{session}/window/rect', {'width': 1180, 'height': 820})
        # Keep history, but turn off session recovery so the next launch opens the document directly.
        js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:"session"})')
        def dialog_click(text):
            wait(lambda: js('const b=[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent===arguments[0]&&!b.disabled);if(!b)return false;b.click();return true', text), lambda: text + js('return document.body.innerText'))
        dialog_click('Turn off and delete saved session')
        wait(lambda: js('return document.querySelector("dialog[open]")?.textContent.includes("Recovery is off")'), 'recovery off')
        dialog_click('Close')
        wait(lambda: js('return !document.querySelector("dialog[open]")'), 'recovery dialog closed')
        report['markdownEditable'] = js('return document.querySelector(".ProseMirror").isContentEditable')
        assert not report['markdownEditable']
        js('const p=document.querySelector(".ProseMirror p");const r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))')
        wait(lambda: js('return document.querySelector("button[aria-label=Request]").classList.contains("tool-active")'))
        report['textSelectionAutomaticallyOpensComposer'] = js('return !!document.querySelector(".feedback-panel")')
        assert not report['textSelectionAutomaticallyOpensComposer']
        wait(lambda: js('return !!document.querySelector(".selection-actions")'))
        (OUT / 'selection-actions.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        js('document.querySelector(".selection-actions button").click()')
        wait(lambda: js('return !!document.querySelector(".feedback-panel textarea")'))
        assert js('return document.querySelector(".feedback-heading button[aria-pressed=true]").textContent') == 'Explain'
        wait(lambda: js('return !!document.querySelector(".selection-highlight i")'))
        (OUT / 'attached-selection.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        input_text('Explain how this works without changing the document.')
        feedback()
        assert js('return document.querySelector(".feedback-panel textarea").value') == 'Explain how this works without changing the document.'
        js('document.querySelector(".feedback-panel textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
        wait(lambda: js('return document.querySelector(".feedback-panel").hidden && !document.querySelector(".selection-highlight")'))
        assert js('return document.querySelector(".feedback-button").getAttribute("data-state")') == 'draft'
        assert js('return document.querySelector(".feedback-button").getAttribute("aria-label")') == 'Request. Unsent draft'
        req(f'/session/{session}/window/rect', {'width': 720, 'height': 480})
        wait(lambda: js('const b=document.querySelector(".feedback-button"),r=b.getBoundingClientRect();return getComputedStyle(b.querySelector(".mark-slot")).display!=="none" && !!b.querySelector(".mark-slot [data-state=draft]") && getComputedStyle(b.querySelector("span")).display==="none" && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth'))
        (OUT / 'hidden-draft-narrow.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        req(f'/session/{session}/window/rect', {'width': 1180, 'height': 820})
        feedback()
        assert js('return document.querySelector(".feedback-panel textarea").value') == 'Explain how this works without changing the document.'
        wait(lambda: js('return !!document.querySelector(".selection-highlight i")'))
        js('document.querySelector(".reveal-selection").click()')
        wait(lambda: js('return document.querySelector(".feedback-panel").hidden && !!document.querySelector(".selection-highlight i")'))
        js('document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
        wait(lambda: js('return !document.querySelector(".selection-highlight")'))
        feedback()
        js('document.querySelector("button[title=\\"Hide\\"]").click()')
        wait(lambda: js('return document.querySelector(".feedback-panel").hidden && !document.querySelector(".selection-highlight")'))
        report['dismissClearsHighlightAndKeepsDraft'] = True
        report['unsentDraftVisibleAtMinimumSize'] = True
        js('const p=document.querySelector(".ProseMirror h2");const r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))')
        js('[...document.querySelectorAll(".selection-actions button")].find(b=>b.textContent==="Change").click()')
        wait(lambda: js('return document.body.innerText.includes("Use new selection")'))
        js('[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Use new selection").click()')
        assert js('return document.querySelector(".feedback-heading button[aria-pressed=true]").textContent') == 'Explain'
        report['replacementPreservesIntent'] = True
        js('[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Discard").click()')
        wait(lambda: js('return !document.querySelector(".feedback-panel")'))
        assert js('return document.querySelector(".feedback-button").textContent') == 'Request'
        js('const p=document.querySelector(".ProseMirror p");const r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))')
        document.write_text(original + '\nChanged before opening the request.\n')
        wait(lambda: js('return document.querySelector(".ProseMirror").innerText.includes("Changed before opening")'))
        js('document.querySelector(".selection-actions button").click()')
        wait(lambda: js('return document.body.innerText.includes("This capture may no longer match")'))
        report['capturePredatesComposer'] = True
        js('[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Discard").click()')
        document.write_text(original)
        wait(lambda: js('return !document.querySelector(".ProseMirror").innerText.includes("Changed before opening")'))
        js('getSelection().removeAllRanges();document.querySelector(".ProseMirror h2").dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))')
        feedback()
        report['contextAfterCollapsingSelection'] = js('return document.querySelector(".feedback-context").innerText')
        assert 'Whole document' in report['contextAfterCollapsingSelection']
        input_text('Explain how this works without changing the document.')
        wait(lambda: js('return document.querySelector(".feedback-panel textarea").value.length>0'))
        feedback()
        time.sleep(.2)
        report['draftAfterRepeatedFeedbackAction'] = js('return document.querySelector(".feedback-panel textarea").value')
        assert report['draftAfterRepeatedFeedbackAction'] == 'Explain how this works without changing the document.'
        input_text('Keep this unsent request.')
        js('document.querySelector(".feedback-panel textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
        wait(lambda: js('return document.querySelector(".feedback-panel").hidden'))
        feedback()
        report['draftAfterEscapeAndReopen'] = js('return document.querySelector(".feedback-panel textarea").value')
        assert report['draftAfterEscapeAndReopen'] == 'Keep this unsent request.'
        other = folder / 'other.md'; other.write_text('# Another document\n\nOther content.\n')
        launch(other)
        wait(lambda: js('return document.querySelector(".ProseMirror h1")?.textContent') == 'Another document')
        assert js('return document.querySelector(".feedback-panel textarea").value') == 'Keep this unsent request.'
        assert js('return document.querySelector(".feedback-context strong").textContent') == 'reading.md'  # a whole-document request names its file in the heading
        launch(document)
        wait(lambda: js('return document.querySelector(".ProseMirror h1")?.textContent') == 'Reading and asking')
        document.write_text(original + '\nAn external update.\n')
        wait(lambda: js('return document.body.innerText.includes("This capture may no longer match")'))
        report['staleContextDisclosed'] = True
        input_text('Explain how this works without changing the document.')
        (OUT / 'reading-feedback.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        req(f'/session/{session}/window/rect', {'width': 720, 'height': 630})
        time.sleep(.2)
        assert js('return document.documentElement.scrollWidth <= innerWidth')
        (OUT / 'narrow-feedback.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        def delivery_visible():
            return js('const panel=document.querySelector(".feedback-panel").getBoundingClientRect();const footer=document.querySelector(".feedback-panel .feedback-delivery").getBoundingClientRect();return footer.top>=panel.top && footer.bottom<=panel.bottom+1 && footer.bottom<innerHeight && footer.right<=innerWidth')
        def delivery_metrics():
            return js('const r=e=>{const b=document.querySelector(e).getBoundingClientRect();return [b.top,b.right,b.bottom,b.left].map(Math.round)};return {text:document.querySelector(".feedback-panel").innerText.slice(0,600),display:getComputedStyle(document.querySelector(".feedback-panel .feedback-delivery")).display,panel:r(".feedback-panel"),footer:r(".feedback-panel .feedback-delivery"),innerHeight,innerWidth}')
        assert delivery_visible(), ('Narrow composer must keep delivery controls visible', delivery_metrics())
        req(f'/session/{session}/window/rect', {'width': 720, 'height': 480})
        time.sleep(.2)
        assert delivery_visible(), ('Minimum window must keep delivery controls visible', delivery_metrics())
        (OUT / 'minimum-feedback.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        report['documentBytesUnchangedByApp'] = document.read_text() == original + '\nAn external update.\n'
        assert report['documentBytesUnchangedByApp']
        report['sentAnyFeedback'] = False
        # Keep delivery faults in the test API object, outside the shipping bridge.
        js('[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Discard").click()')
        js('document.querySelector(".messages button[aria-label^=\\"Dismiss\\"]")?.click()')
        # A fixed agent and its answers. `api.sendFeedback` and `api.agentTargets` are read when used, so they are replaced on
        # the api object; the Requests store was built with copies of its other functions, so the status, change, and answer
        # reads are replaced on its own transport, found through React as the Monaco editor is in desktop-smoke.py.
        # Nothing here is a hook in the shipping app.
        find_requests = '''
          const el=document.querySelector('.app');let store;
          for(let f=el[Object.keys(el).find(k=>k.startsWith('__reactFiber$'))];f&&!store;f=f.return)for(let h=f.memoizedState;h&&typeof h==='object'&&!store;h=h.next){const v=h.memoizedState,c=Array.isArray(v)?v[0]:v;if(c&&c.io&&typeof c.io.feedbackStatus==='function'&&typeof c.snapshot==='function')store=c}
          if(!store)throw Error('Requests store not found');
        '''
        js('''import(document.querySelector('script[type=module]').src).then(m=>{
          const api=Object.values(m).find(v=>v&&typeof v.sendFeedback==='function');
          window.__sent=[];window.__settled=false;
          api.agentTargets=async()=>[{id:'fixture-pi',label:'Fixture Pi',projectRoot:arguments[0],connected:true,busy:false}];
          api.sendFeedback=async(_target,message)=>{__sent.push(message);if(__sent.length===2)throw Error('Fixture lost receipt');return {id:message.id,status:'received',delivery:'queued'}};
        ''' + find_requests + '''
          const path=arguments[1];
          store.io.feedbackStatus=async(_target,id)=>({id,status:__settled?'settled':'received',delivery:__settled?'consumed':'queued'});
          store.io.requestChanges=async()=>({files:[{path,status:'modified'}],incomplete:false});
          store.io.agentAnswer=async(_target,id)=>id===__sent[0].id
            ? {state:'answered',text:'The passage introduces the second section.'} : {state:'none'};
          window.__requestsFixture=true;
        })''', str(folder), str(document))
        wait(lambda: js('return window.__requestsFixture'))
        for index, intent in enumerate(['Explain', 'Review', 'Change']):
            js('const p=document.querySelector(arguments[0]),r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))', '.ProseMirror h2' if index == 1 else '.ProseMirror p')
            wait(lambda: js('return !!document.querySelector(".selection-actions")'))
            js('[...document.querySelectorAll(".selection-actions button")].find(b=>b.textContent===arguments[0]).click()', intent)
            wait(lambda: js('return document.querySelector(".feedback-heading button[aria-pressed=true]")?.textContent') == intent)
            assert js('return document.querySelector(".feedback-panel textarea").value') == ''
            assert not js('return document.querySelector(".feedback-panel textarea").readOnly')
            if index == 2:
                input_text('Keep this unsent edit while I read history.')
                break
            wait(lambda: js('return [...document.querySelectorAll(".feedback-panel button")].some(b=>b.textContent==="Send to Pi"&&!b.disabled)'), lambda: js('return document.querySelector(".feedback-panel").innerText'))
            js('[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Send to Pi").click()')
            wait(lambda: js('return __sent.length') == index + 1)
            if index == 1:
                wait(lambda: js('return document.querySelector(".feedback-panel .error")?.textContent.includes("Fixture lost receipt")'))
        assert js('return new Set(__sent.map(m=>m.id)).size') == 2
        js('window.__settled=true;if(!document.querySelector(".sidebar"))document.querySelector(".sidebar-toggle").click()')
        # The Requests view appears once a request has an outcome.
        wait(lambda: js('return [...document.querySelectorAll(".sidebar-views button")].some(b=>b.textContent==="Requests")'), 'Requests view offered')
        js('[...document.querySelectorAll(".sidebar-views button")].find(b=>b.textContent==="Requests").click()')
        wait(lambda: js('return document.querySelectorAll(".request-history > ul > li").length') == 2)
        def statuses():
            return js('return [...document.querySelectorAll(".request-history-status")].map(n=>n.textContent)')
        wait(lambda: 'Turn ended, not checked' in statuses(), lambda: str(statuses()))
        js('document.querySelector(".request-history summary").click()')
        wait(lambda: js('return document.querySelector(".feedback-panel").hidden'))
        js('[...document.querySelectorAll(".request-history button")].find(b=>b.textContent==="Check receipt").click()')
        wait(lambda: js('return [...document.querySelectorAll(".request-history-status")].every(n=>n.textContent==="Turn ended, not checked")'))
        assert js('return __sent.length') == 2, 'Checking a receipt must not send again'
        assert not js('return !!document.querySelector(".messages")'), 'Fresh selections must not use an earlier attachment'
        for theme, width, height in [('dark', 1180, 820), ('light', 720, 480)]:
            req(f'/session/{session}/window/rect', {'width': width, 'height': height})
            js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:"theme-"+arguments[0]})', theme)
            time.sleep(.2)
            # At 720 by 480 the window closed the sidebar; open it, so the check runs over the Requests list itself.
            js('if(!document.querySelector(".sidebar"))document.querySelector(".sidebar-toggle").click()')
            wait(lambda: js('return !!document.querySelector(".sidebar .request-history")'))
            assert js('return document.documentElement.scrollWidth<=innerWidth && (!document.querySelector(".sidebar") || document.querySelector(".sidebar").scrollWidth<=document.querySelector(".sidebar").clientWidth)')
            (OUT / f'requests-{theme}.png').write_bytes(base64.b64decode(req(f'/session/{session}/screenshot')))
        # Under 860px the window closed the sidebar; the history below lives in it, so widen again and wait for it.
        req(f'/session/{session}/window/rect', {'width': 1180, 'height': 820})
        wait(lambda: js('return !!document.querySelector(".sidebar .request-history")'))
        js('document.querySelector(".request-history .request-file").click()')
        wait(lambda: js('return document.querySelector(".notice-banner")?.textContent.includes("No before-version")'))
        assert 'since you last reviewed' in js('return document.querySelector(".changes-bar").textContent')
        feedback()
        assert js('return document.querySelector(".feedback-panel textarea").value') == 'Keep this unsent edit while I read history.'
        assert document.read_text() == original + '\nAn external update.\n'
        report['freshRequestForEachIntent'] = True
        report['historyPreservesUnsentDraft'] = True
        report['backgroundReceiptsAndUncertainDelivery'] = True
        report['expiredRequestSnapshotKeepsReviewMarks'] = True

        # Leave one turn going as well as an answered Explain. Neither may resume after restart.
        answer = 'The passage introduces the second section.'
        wait(lambda: js('return document.querySelector(".request-history .request-answer-text")?.textContent') == answer, 'Explain answered')
        js('window.__settled=false;[...document.querySelectorAll(".feedback-panel button")].find(b=>b.textContent==="Send to Pi").click()')
        wait(lambda: js('return __sent.length') == 3, 'third request sent')
        ids = js('return __sent.map(m=>m.id)')
        history = Path.home() / 'Library/Application Support' / identifier / 'history/requests.json'
        def saved():
            entries = {item['id']: item for item in json.loads(history.read_text())['entries']}
            return (set(entries) == set(ids) and entries[ids[0]].get('answer', {}).get('text') == answer
                    and entries[ids[2]]['state'] == 'waiting')
        wait(saved, 'answers and the unfinished turn on disk')
        for pid in _pids(BINARY.resolve()):
            os.kill(pid, signal.SIGTERM)
        wait(lambda: not _pids(BINARY.resolve()), 'test app stopped')
        launch(document)
        wait(lambda: req('/status')['ready'], 'restarted WebDriver')
        session = req('/session', {'capabilities': {}})['sessionId']
        wait(lambda: js('return !!document.querySelector(".ProseMirror p")'), 'document reopened')
        # The restarted store has real transports. Count every follow-up during inspection
        # and at least two ticks of its own polling loop, including a turn closed mid-flight.
        js(find_requests + '''
          window.__restored=store;
          window.__calls=[];
          for(const key of ["feedbackStatus","agentAnswer","requestChanges","sendFeedback"]){
            const send=store.io[key];
            if(typeof send!=="function")throw Error("Missing "+key);
            store.io[key]=(...args)=>{__calls.push(key);return send(...args)}
          }
        ''')
        wait(lambda: js('return __restored.snapshot().length===3 && __restored.snapshot().every(r=>r.restored && !r.target.connected)'), 'restored store')
        assert sorted(js('return __restored.snapshot().map(r=>r.context.id)')) == sorted(ids)
        js('if(!document.querySelector(".sidebar"))document.querySelector(".sidebar-toggle").click()')
        wait(lambda: js('const b=[...document.querySelectorAll(".sidebar-views button")].find(b=>b.textContent==="Requests");if(!b)return false;b.click();return true'), 'Requests after restart')
        wait(lambda: len(statuses()) == 3, 'three restored requests')
        assert statuses().count('Turn ended, not checked') == 2 and 'Closed before it ended' in statuses(), statuses()
        js('document.querySelectorAll(".request-history summary").forEach(s=>s.click())')
        wait(lambda: js('''
            const row=[...document.querySelectorAll(".request-history li")].find(li=>li.querySelector("strong")?.textContent==="Explain");
            return row?.innerText.includes("This passage deserves a closer explanation.")
                && row.querySelector(".request-answer-text")?.innerText===arguments[0]
        ''', answer), 'restored Explain with its quote and answer')
        assert not js('return [...document.querySelectorAll(".request-history li button")].some(b=>b.textContent!=="Copy")')
        ticks = js('return __restored.ticks')
        wait(lambda: js('return __restored.ticks') >= ticks + 2, 'two follow ticks')
        calls = js('return __calls')
        assert calls == [], calls
        report['historyRestoresAnswer'] = True
        report['restoredRequestsFollowed'] = len(calls)
        report['result'] = 'PASS'
        report.update(guard.check())
(OUT / 'probe.json').write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
