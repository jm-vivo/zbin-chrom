"""Offline fixture for the extension. Run with Python, Playwright and local Chrome."""

import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright


EXTENSION = Path(__file__).resolve().parents[1] / "extension"
SCRIPT = (EXTENSION / "x-bookmarks.js").read_text()
URL = "https://x.com/i/bookmarks"
FIXTURE = """
<!doctype html><meta charset="UTF-8">
<a id="owner" data-testid="AppTabBar_Profile_Link" href="/Alice">Profile</a>
<main id="timeline" data-testid="primaryColumn"></main>
"""
# Exercise the injected function against real DOM, replacing the tab, timers and
# desktop service. The browser is offline. No X or local account is accessed.
MOCKS = """
const run = {tabId:9};
const posts = [], progress = [], local = {}, alarms = {};
const BRIDGE_BASE = "http://127.0.0.1:49271";
const detectBrowserKind = () => "chrome";
const tab = { id: 9, url: location.href };
window.setTimeout = fn => queueMicrotask(fn);
window.fetch = async (url, init) => {
  if (url === BRIDGE_BASE + "/health") return Response.json({ok:true, xBookmarks:true});
  if (url !== BRIDGE_BASE + "/api/x-bookmarks" || init.method !== "POST")
    throw Error("unexpected request");
  posts.push(JSON.parse(init.body));
  return Response.json({ok: true, bookmarkCount: posts.flatMap(p => p.bookmarks).length});
};
Object.assign(window.chrome, {
  tabs: { query: async () => [tab] },
  runtime: {onMessage: {addListener() {}}, onStartup:{addListener(){}}, onInstalled:{addListener(){}}},
  alarms: {onAlarm: {addListener() {}}, async get(k){return alarms[k];},
           async create(k,v){alarms[k]=v;}, async clear(k){delete alarms[k];}},
  permissions: {contains: async () => true},
  storage: {local: {
    get: async () => structuredClone(local),
    set: async patch => Object.assign(local,structuredClone(patch)),
  }, session: { set: ({xSync}) => progress.push({...xSync}) } },
  scripting: { executeScript: async ({func,args}) => {
    if (args.includes(undefined)) throw Error("unserializable injection arguments");
    return [{result: func(...args)}];
  } },
});
const item = (id, content="") => `<article data-testid="tweet">
  <a href="/Author/status/${id}?s=12"><time datetime="2025-09-04T12:00:00Z"></time></a>
  ${content}</article>`;
const timeline = document.querySelector("main");
const owner = document.querySelector("#owner");
timeline.innerHTML = item(1);
"""


class TestXSync(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel="chrome")

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def collect(self, setup):
        context = self.browser.new_context(offline=True, service_workers="block")
        try:
            context.route("**/*", lambda route: route.fulfill(body=FIXTURE, content_type="text/html"))
            page = context.new_page()
            page.goto(URL)
            page.add_script_tag(content=MOCKS + SCRIPT)
            return page.evaluate("""async () => {
              %s
              await collectXBookmarks(run);
              return [posts,progress.at(-1)];
            }""" % setup)
        finally:
            context.close()

    def test_virtualized_bookmarks(self):
        batches, status = self.collect("""
          const quote = '<div role="link"><div data-testid="tweetText">quoted</div></div>';
          timeline.innerHTML = item("12345678901234567890",
            '<div data-testid="tweetText">First<br>row<img alt="🍎"></div>' + quote)
            + item(2, quote)
            + item(3, '<button data-testid="bookmark"></button>')
            + '<div style="height:2000px"></div>';
          window.scrollBy = () => {
            timeline.style = "overflow:hidden;height:200px";
            timeline.innerHTML = item(2) + Array.from({length:101},(_,i)=>item(i+4)).join("");
          };
        """)
        self.assertEqual([len(b["bookmarks"]) for b in batches], [2, 100, 1])
        self.assertEqual(batches[0]["handle"], "alice")
        self.assertEqual(batches[0]["bookmarks"][0], {
            "id": "12345678901234567890", "author": "Author",
            "text": "First\nrow🍎", "publishedAt": 1756987200000,
        })
        self.assertEqual(batches[0]["bookmarks"][1]["text"], "")
        self.assertEqual(status["count"], 103)
        self.assertFalse(status["running"])

    def test_bookmarks_redirect_and_history_routes(self):
        for path in ("/i/history", "/i/history/?s=12#saved", "/i/history/bookmarks",
                     "/i/history/bookmarks/123", "/i/bookmarks/123", "/i/bookmarks/all"):
            with self.subTest(path=path):
                batches, status = self.collect("""
                  history.replaceState(null, "", "%s");
                  tab.url = location.href;
                  chrome.storage.session.get = async () => ({xSync: {
                    running:false, error:"已离开 X 书签页，请登录并重新打开书签。"
                  }});
                  const current = await getXStatus();
                  if (current.tabId !== 9 || current.status?.error) throw Error("stale page state");
                  run.tabId = current.tabId;
                  chrome.tabs.create = () => { throw Error("duplicate tab"); };
                """ % path)
                self.assertEqual(status["count"], 1)
                self.assertEqual(batches[0]["handle"], "alice")
        # SPA redirects after the worker checked the legacy URL.
        batches, status = self.collect("history.replaceState(null,'','/i/history')")
        self.assertEqual(status["count"], 1)

    def test_history_excludes_likes_and_unrelated_feeds(self):
        for route in ("/i/history/likes", "/i/history/visits", "/i/history?tab=likes",
                      "/i/history/bookmarks/abc", "/i/history-other", "/i/flow/login"):
            batches, status = self.collect("history.replaceState(null,'','%s')" % route)
            self.assertEqual(batches, [])
            self.assertIn("error", status)
        batches, status = self.collect("""
          history.replaceState(null,"","/i/history");
          timeline.insertAdjacentHTML("afterbegin", '<a role="tab" aria-selected="true" href="/i/history/likes">Likes</a>');
        """)
        self.assertEqual(batches, [])
        self.assertIn("点赞", status["error"])

    def test_retry_after_redirect_and_reject_no_access(self):
        batches, status = self.collect("""
          chrome.tabs.get = async () => tab;
          const execute = chrome.scripting.executeScript;
          let first = true;
          chrome.scripting.executeScript = async args => {
            if (first) {
              first = false;
              history.replaceState(null, "", "/i/history");
              tab.url = location.href;
              throw Error("Frame replaced");
            }
            return execute(args);
          };
        """)
        self.assertEqual(status["count"], 1)
        batches, status = self.collect("""
          chrome.tabs.get = async () => tab;
          chrome.scripting.executeScript = async () => { throw Error("No permission"); };
        """)
        self.assertEqual(batches, [])
        self.assertIn("允许访问", status["error"])

    def test_1000_then_manual_and_scheduled_incremental(self):
        result = self.collect("""
          let turns = 0, opens = 0, closes = 0;
          const show = start => {
            timeline.style.height = start < 951 ? "2000px" : "120px";
            timeline.style.overflow = "hidden";
            timeline.innerHTML = Array.from({length:50},(_,i)=>item(start+i)).join("");
          };
          window.scrollTo = () => {};
          window.scrollBy = () => { turns++; show(turns*50+1); };
          show(1);
          await collectXBookmarks({tabId:9});
          const first = {count:progress.at(-1).count, turns};
          posts.length=0; turns=0; show(1);
          await collectXBookmarks({tabId:9});
          const again = {posts:posts.length, turns, note:progress.at(-1).note};
          chrome.tabs.create = async ({active}) => {
            if (active) throw Error("stole focus");
            return {id:50+(++opens)};
          };
          chrome.tabs.get = async id => ({id, url:location.href, status:"complete", active:false});
          chrome.tabs.remove = async () => {closes++;};
          await scheduleXSync();
          const timer = alarms[xAlarm]?.periodInMinutes;
          await autoSyncX();
          const automatic = {posts:posts.length,turns};
          timeline.insertAdjacentHTML("afterbegin",item(1001)+item(1002)+item(1003).replace("2025-","2008-"));
          await autoSyncX();
          const added = progress.at(-1).added;
          timeline.querySelector("article").insertAdjacentHTML("beforeend",'<div data-testid="tweetText">edited</div>');
          await autoSyncX();
          const updated = progress.at(-1).updated;
          local.xAuto=false;
          await scheduleXSync();
          await autoSyncX();
          return {first,again,automatic,added,updated,turns,opens,closes,timer,off:!alarms[xAlarm],
            ids:posts.map(p=>p.bookmarks.map(b=>b.id))};
        """)
        self.assertEqual(result["first"], {"count":1000,"turns":19})
        self.assertEqual(result["again"], {"posts":0,"turns":0,"note":"已是最新"})
        self.assertEqual(result["automatic"], {"posts":0,"turns":0})
        self.assertEqual(result["ids"], [["1001","1002","1003"],["1001"]])
        self.assertEqual([result[k] for k in ("added","updated","turns","opens","closes","timer","off")],
                         [3,1,0,3,3,15,True])

    def test_retry_two_after_restart_and_one_new(self):
        result = self.collect("""
          timeline.style="height:120px;overflow:hidden";
          timeline.innerHTML=Array.from({length:100},(_,i)=>item(i+1)).join("");
          const send=window.fetch;
          window.fetch=async (url,init)=>{
            const result=await send(url,init);
            if(init.method==="POST" && posts.length===1)
              return Response.json({ok:true,bookmarkCount:98,failedIds:["46","88"]});
            return result;
          };
          await collectXBookmarks({tabId:9});
          const first=progress.at(-1);
          const cache=structuredClone(local);
          chrome.storage.local.get=async()=>structuredClone(cache);
          chrome.storage.local.set=async patch=>Object.assign(cache,structuredClone(patch));
          timeline.insertAdjacentHTML("afterbegin",item(101));
          await collectXBookmarks({tabId:9});
          return [first,progress.at(-1),posts.slice(1).flatMap(p=>p.bookmarks.map(b=>b.id))];
        """)
        self.assertEqual((result[0]["count"], result[0]["failed"]), (98,2))
        self.assertEqual((result[1]["count"], result[1]["failed"]), (3,0))
        self.assertEqual(result[2], ["46","88","101"])

    def test_interrupted_scan_is_not_complete_and_accounts_are_isolated(self):
        result = self.collect("""
          const first={tabId:9};
          timeline.style.height="2000px";
          window.scrollBy=()=>{first.stop=true};
          await collectXBookmarks(first);
          const incomplete = local["xScope:alice:all"].head.length===0;
          window.scrollBy=()=>{timeline.style.height="120px";timeline.innerHTML=item(2)};
          await collectXBookmarks({tabId:9});
          history.replaceState(null,"","/i/history/bookmarks/123");
          timeline.innerHTML=item(3);
          await collectXBookmarks({tabId:9});
          owner.href="/Bob";
          await collectXBookmarks({tabId:9});
          return [incomplete,local.xTargets,posts.map(p=>[p.handle,p.bookmarks.map(b=>b.id)])];
        """)
        self.assertEqual(result, [True,["alice:all","alice:123","bob:123"],
            [["alice",["1"]],["alice",["2"]],["alice",["3"]],["bob",["3"]]]])

    def test_timeout_and_concurrent_start(self):
        result = self.collect("""
          timeline.innerHTML+='<div role="progressbar"></div>';
          await Promise.all([startXSync({tabId:9}),startXSync({tabId:9})]);
          return [progress.at(-1),local["xScope:alice:all"].head,posts.length];
        """)
        self.assertIn("超时",result[0]["error"])
        self.assertEqual(result[1:], [[],1])

    def test_account_change(self):
        batches, status = self.collect("""
          timeline.style.height = "2000px";
          window.scrollBy = () => { owner.href = "/Bob"; timeline.innerHTML = item(2) };
        """)
        self.assertEqual([b["handle"] for b in batches], ["alice"])
        self.assertEqual(status["count"], 1)
        self.assertIn("账号已切换", status["error"])

    def test_stop_and_partial_failure(self):
        for action in ["run.stop = true", "window.fetch = async () => Response.error()"]:
            _, status = self.collect("""
              timeline.style.height = "2000px";
              let step = 0;
              window.scrollBy = () => {
                if (++step === 1) timeline.innerHTML = item(2);
                else { %s; timeline.style.height = "100px"; }
              };
            """ % action)
            if action.startswith("run"):
                self.assertIn("已停止", status["note"])
                self.assertEqual(status["count"], 2)
            else:
                self.assertIn("发送失败", status["error"])
                self.assertEqual(status["count"], 1)

    def test_wrong_page_missing_login_and_empty_account(self):
        for action, message in [
            ("tab.url='https://x.com.evil.test/i/bookmarks'", "书签页"),
            ("tab.id=10", "当前 X 书签页"),
            ("history.replaceState(null,'','/home')", "已离开"),
            ("owner.remove()", "无法识别"),
            ("timeline.innerHTML=''", "未读到"),
            ("timeline.innerHTML='<div data-testid=emptyState></div>'", "暂无书签"),
        ]:
            batches, status = self.collect(action)
            self.assertEqual(batches, [])
            self.assertIn(message, status.get("error", status.get("note")))

    def open_popup(self, scenario="current"):
        page = self.browser.new_page(offline=True, viewport={"width": 360, "height": 600})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        self.addCleanup(self.assertEqual, errors, [])
        self.addCleanup(page.close)
        page.add_init_script("""
          const scenario = new URLSearchParams(location.search).get("scenario");
          window.commands = [];
          window.state = {
            ok: true, browser: "chrome", accountEmail: "work@example.com", bookmarkCount: 42,
            prefs: {lastSyncAt: Date.now()}, x: {incremental:true, allowed:true, tabId: 9},
            bridge: {ok: true, xBookmarks: true, accounts: [
              {accountEmail: "work@example.com", browser: "chrome", bookmarkCount: 42},
              {accountEmail: "other@example.com", browser: "edge", bookmarkCount: 150},
            ]},
          };
          if (scenario === "old-worker") delete state.x;
          if (scenario === "previous") state.x = {canOpen:true, tabId:9};
          if (scenario === "deny" || scenario === "new-tab") Object.assign(state.x, {tabId:null,allowed:false});
          let session;
          Object.assign(window.chrome, {
            permissions: {async request({origins}) {
              commands.push(origins[0]);
              return scenario !== "deny";
            }},
            runtime: {
              getManifest() {
                const manifest = %s;
                manifest.permissions = manifest.permissions.filter(p => p !== scenario);
                return manifest;
              },
              reload() {commands.push("reload");},
              sendMessage({type}, done) {
                if (type === "GET_STATUS") {
                  if (scenario !== "offline-worker") return done(state);
                  this.lastError = {message: "Receiving end does not exist."};
                  done();
                  delete this.lastError;
                  return;
                }
                commands.push(type);
                if (type === "SYNC_NOW") return done({ok:true, bookmarkCount:42});
                const running = type === "START_X_SYNC";
                state.x.status = {running, handle:"testaccount", count:100, total:145,
                                  note: running ? "" : "已停止，可再次同步。"};
                session({xSync:{newValue:state.x.status}}, "session");
                return Promise.resolve({ok:true});
              },
            },
            storage: {onChanged:{addListener(f) {session=f;}}},
            tabs: {async create({url}) {commands.push(url);}},
          });
        """ % (EXTENSION / "manifest.json").read_text())
        page.set_default_timeout(2000)
        page.goto((EXTENSION / "popup.html").as_uri() + "?scenario=" + scenario)
        return page

    def test_popup_upgrade(self):
        page = self.open_popup("old-worker")
        self.assertEqual(page.locator("#connText").inner_text(), "已连接桌面端")
        page.get_by_role("button", name="打开 X 书签").click()
        page.get_by_role("button", name="重新加载插件").click()
        self.assertEqual(page.evaluate("commands"), [URL, "reload"])
        self.assertLessEqual(page.evaluate("document.body.scrollWidth"), 360)

        # Reloading closes the popup. Reopen it with the upgraded worker on X.
        page.goto((EXTENSION / "popup.html").as_uri())
        self.assertTrue(page.locator("#xReloadBtn").is_hidden())
        page.get_by_role("button", name="同步 X 书签").click()
        self.assertEqual(page.evaluate("commands"), ["START_X_SYNC"])

    def test_popup_missing_runtime_permission(self):
        for missing in ("activeTab", "scripting", "previous"):
            with self.subTest(missing=missing):
                page = self.open_popup(missing)
                page.locator("#xBtn").click()
                page.locator("#xReloadBtn").click()
                self.assertEqual(page.evaluate("commands"), [URL, "reload"])

    def test_popup_unavailable_worker(self):
        page = self.open_popup("offline-worker")
        page.get_by_role("button", name="打开 X 书签").click()
        self.assertEqual(page.evaluate("commands"), [URL])

    def test_direct_sync(self):
        page = self.open_popup("new-tab")
        self.assertTrue(page.get_by_role("button", name="打开 X 书签").is_enabled())
        page.get_by_role("button", name="同步 X 书签历史").click()
        self.assertEqual(page.evaluate("commands"), ["https://x.com/*", "START_X_SYNC"])
        page.get_by_role("button", name="停止同步").click()
        denied = self.open_popup("deny")
        denied.locator("#xSyncBtn").click()
        self.assertEqual(denied.evaluate("commands"), ["https://x.com/*"])
        self.assertIn("未获", denied.locator("#xStatus").inner_text())
        self.assertTrue(denied.locator("#xSyncBtn").is_enabled())
        denied.locator("#xBtn").click()
        self.assertEqual(denied.evaluate("commands"), ["https://x.com/*", URL])

    def test_worker_opens_and_waits_for_bookmarks(self):
        setup = """
          run.tabId = null;
          tab.url = "https://example.org/";
          chrome.permissions = {contains: async ({origins}) => origins[0] === "https://x.com/*"};
          chrome.tabs.create = async ({url,active}) => {
            if (url !== location.href || !active) throw Error("unexpected tab");
            return {id:53};
          };
          let attempts = 0;
          chrome.tabs.get = async id => id === 53 && ++attempts > 2 ? {url:location.href} : {};
          const execute = chrome.scripting.executeScript;
          chrome.scripting.executeScript = args => {
            if (args.target.tabId !== 53) throw Error("wrong target");
            return execute(args);
          };
        """
        batches, status = self.collect(setup)
        self.assertEqual(status["count"], 1)
        self.assertEqual(batches[0]["handle"], "alice")
        batches, status = self.collect(setup + """
          history.replaceState(null, "", "/i/history");
          chrome.tabs.create = async () => ({id: 53});
          chrome.tabs.get = async () => ({url:location.href, status:"complete"});
        """)
        self.assertEqual(status["count"], 1)
        for action, expected in [
            ('chrome.tabs.get = async () => ({url:"https://x.com/i/flow/login"})', "登录"),
            ('chrome.tabs.get = async () => null', "关闭"),
            ('chrome.permissions.contains = async () => false', "重新同步"),
        ]:
            batches, status = self.collect(setup + action)
            self.assertEqual(batches, [])
            self.assertIn(expected, status["error"])

    def test_popup_actions(self):
        page = self.open_popup()
        page.get_by_role("button", name="同步 X 书签").click()
        self.assertIn("已同步 100 条", page.locator("#xStatus").inner_text())
        self.assertLessEqual(page.evaluate("document.body.scrollWidth"), 360)
        page.get_by_role("button", name="停止").click()
        self.assertIn("已停止", page.locator("#xStatus").inner_text())
        page.get_by_role("button", name="同步当前账号书签").click()
        self.assertIn("已同步 42", page.locator("#statusMsg").inner_text())
        page.evaluate("state.x.tabId=null;refreshStatus()")
        page.get_by_role("button", name="打开 X 书签").click()
        self.assertEqual(page.evaluate("window.commands"), ["START_X_SYNC", "STOP_X_SYNC", "SYNC_NOW", URL])


if __name__ == "__main__":
    unittest.main()
