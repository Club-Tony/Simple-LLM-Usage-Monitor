import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Static checks on the AutoHotkey sources (they cannot be unit-tested from Node).
const sources = ["Usage_Monitor_GUI.ahk", "Usage_Monitor.ahk"].map((name) => ({
  name,
  text: readFileSync(new URL(`./${name}`, import.meta.url), "utf8")
}));

test("every IniRead names a default, so a missing key never reads as the word ERROR", () => {
  // AutoHotkey v1's IniRead returns "ERROR" for a missing key when the Default parameter is
  // omitted or blank. A blank claudeProfile default once made fresh installs pass
  // -ClaudeProfile "ERROR" to the bridge and list "ERROR" in the Settings window.
  let count = 0;
  for (const { name, text } of sources) {
    text.split(/\r?\n/).forEach((line, index) => {
      const match = line.match(/^\s*IniRead\s*,(.*)$/i);
      if (!match) return;
      count++;
      const params = match[1].split(",").map((part) => part.trim());
      // OutputVar, Filename, Section, Key, Default
      assert.ok(params.length >= 5 && params[4] !== "", `${name}:${index + 1} IniRead has no default: ${line.trim()}`);
    });
  }
  assert.ok(count >= 15, `found only ${count} IniRead lines; the source pattern may have changed`);
});

// The add-on column (addon-provider.mjs): only the host script can name a module, and the GUI
// passes it to the bridge from that one place. No settings, state or snapshot value names code.
test("the add-on module comes only from the host setting, never from a file", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const standalone = sources.find(source => source.name === "Usage_Monitor.ahk").text;
  const assignments = gui.split(/\r?\n/).filter(line => /^\s*usageMonitorAddonModule\s*:=/.test(line));
  assert.deepEqual(assignments.map(line => line.trim().replace(/\s*;.*$/, "")), ["usageMonitorAddonModule := usageMonitorHostAddonModule"]);
  assert.doesNotMatch(standalone, /usageMonitorHostAddonModule\s*:=/, "the standalone app never names an add-on");
  for (const { name, text } of sources) {
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*IniRead\b/i.test(line)) assert.doesNotMatch(line, /addon\s*module|addonModule|AddonPath/i, `${name}: ${line.trim()}`);
    }
  }
  // The bridge argument carries that variable (or a word the bridge rejects), nothing else.
  assert.match(gui, /-AddonModule """ [.] [(]RegExMatch[(]usageMonitorAddonModule, /);
  assert.equal((gui.match(/-AddonModule/g) || []).length, 1);
});

// Extra dock apps (usageMonitorHostDockApps): a host-only list, parsed once. No settings, state or
// snapshot value adds a window to dock to.
test("extra dock apps come only from the host setting, never from a file", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const standalone = sources.find(source => source.name === "Usage_Monitor.ahk").text;
  const assignments = gui.split(/\r?\n/).filter(line => /^\s*usageMonitorDockApps\s*:=/.test(line));
  assert.deepEqual(assignments.map(line => line.trim().replace(/\s*;.*$/, "")), ["usageMonitorDockApps := UsageMonitorParseDockApps(usageMonitorHostDockApps)"]);
  assert.doesNotMatch(standalone, /usageMonitorHostDockApps\s*:=/, "the standalone app adds no dock apps");
  for (const { name, text } of sources) {
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*IniRead\b/i.test(line)) assert.doesNotMatch(line, /dock\s*apps?/i, `${name}: ${line.trim()}`);
    }
  }
  // The parser skips the built-in type names, so a host cannot take over their saved positions.
  assert.match(gui, /if appType in vscode,claude,codex,grok-terminal,screen/);
});

test("the add-on link is opened only after the strict https check", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const body = gui.slice(gui.indexOf("UsageMonitorOpenAddonPage()\r\n{"), gui.indexOf("}", gui.indexOf("UsageMonitorOpenAddonPage()\r\n{")));
  assert.match(body, /UsageMonitorAddonLinkIsSafe[(]usageMonitorAddonLink[)]/);
  assert.match(gui, /UsageMonitorAddonLinkIsSafe[(]url[)]\r?\n\{\r?\n\s*return RegExMatch[(]url, "\^https:\/\/\[A-Za-z0-9[.]-\]\+[(]\/\[A-Za-z0-9[.]_~\/-\]\*[)]\?\$"[)] > 0/);
});

test("add-on controls are built, coloured and saved only when the host has an add-on", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const lines = gui.split(/\r?\n/);
  // Every line that creates an add-on control sits inside an `if (usageMonitorAddonActive)` block
  // (or carries that condition itself); a colour key for a blank hwnd repaints the whole desktop.
  lines.forEach((line, index) => {
    if (!/Gui, UsageMon:Add, .*vUsageMon(Addon|MiniHideAddon|MiniDivider3)\b/.test(line)
      && !/usageMonitorCtrlColors\[usageMonitorHwnd(Addon\w*|MiniHideAddon)\] :=/.test(line)) return;
    const context = lines.slice(Math.max(0, index - 16), index + 1).join("\n");
    const hwnd = (line.match(/usageMonitorCtrlColors\[(usageMonitorHwnd\w+)\]/) || [])[1];
    const hwndGuard = hwnd && new RegExp(`if \\(${hwnd}\\)\\s*$`).test(lines[index - 1] || "");
    assert.ok(/usageMonitorAddonActive/.test(context) || hwndGuard, `line ${index + 1} is not gated: ${line.trim()}`);
  });
  // A Save where the row was not built leaves [Providers] addon alone (settings.ini is shared).
  assert.match(gui, /if [(]usageMonitorAddonActive && addonIndex[)]\r?\n\s*\{\r?\n\s*addon := /);
});

test("the model-row wheel handler ignores the Settings window", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const start = gui.indexOf("UsageMonWM_MOUSEWHEEL(wParam, lParam, msg, hwnd)");
  assert.ok(start > 0, "wheel handler missing");
  const body = gui.slice(start, gui.indexOf("\nUsageMonitorWheelDelta(", start));
  assert.match(body, /if \(hwnd = usageMonitorSettingsHwnd\)\r?\n\s*return/);
  assert.match(body, /UsageMonitorIsSettingsWindow\(hwnd\)/);
  assert.match(body, /usageMonitorClaudeMetricCount <= 4/);
});

test("a Claude model row is coloured only inside the block that creates it", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const lines = gui.split(/\r?\n/);
  const colorAt = lines.findIndex(line => /usageMonitorCtrlColors\[usageMonitorHwndClaudeModel2\] :=/.test(line));
  assert.ok(colorAt > 0, "model row colour key missing");
  const context = lines.slice(Math.max(0, colorAt - 12), colorAt + 1).join("\n");
  assert.match(context, /if \(usageMonitorClaudeModel2Active\)/);
  assert.match(context, /GuiControlGet, usageMonitorHwndClaudeModel2, UsageMon:Hwnd, UsageMonClaudeModel2/);
  assert.match(lines[colorAt - 1], /if \(usageMonitorHwndClaudeModel2\)/);
  const addAt = lines.findIndex(line => /vUsageMonClaudeModel2\b/.test(line) && /Gui, UsageMon:Add/.test(line));
  assert.ok(addAt > 0, "model row control missing");
  const addContext = lines.slice(Math.max(0, addAt - 8), addAt + 1).join("\n");
  assert.match(addContext, /if \(usageMonitorClaudeModel2Active\)/);
});
test("the hover wheel hotkeys, and so the mouse hook, exist only while the Claude rows overflow", () => {
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  // A static wheel hotkey would keep a system-wide mouse hook installed for every user.
  assert.doesNotMatch(gui, /^\s*[~*$]*Wheel(Up|Down|Left|Right)::/m);
  assert.doesNotMatch(gui, /^#If\s+UsageMonitorClaudeWheelHotkey/m);
  const body = (name) => {
    const start = gui.indexOf(`\n${name}(`);
    assert.ok(start > 0, `${name} missing`);
    return gui.slice(start, gui.indexOf("\n}", start));
  };
  const sync = body("UsageMonitorSyncClaudeWheelHotkeys");
  assert.match(sync, /usageMonitorVisible && usageMonitorGuiReady && usageMonitorViewMode = "full"/);
  assert.match(sync, /usageMonitorClaudeMetricCount > 4/);
  assert.match(sync, /Hotkey, WheelUp, Off/);
  assert.match(sync, /Hotkey, WheelDown, Off/);
  assert.match(sync, /Hotkey, If\r?\n/);
  for (const caller of ["ShowUsageMonitorPopup", "HideUsageMonitorPopup", "UsageMonitorApplySnapshot"]) {
    assert.match(body(caller), /UsageMonitorSyncClaudeWheelHotkeys\(\)/, `${caller} does not sync the wheel hotkeys`);
  }
});
test("time since the last input never pauses refreshing; only a display that is off does", () => {
  // A 5-minute input timeout once froze the numbers while someone watched an agent work.
  const gui = sources.find(source => source.name === "Usage_Monitor_GUI.ahk").text;
  const code = gui.split(/\r?\n/).filter(line => !/^\s*;/.test(line)).join("\n");
  const body = (name) => {
    const start = code.indexOf(`\n${name}(`);
    assert.ok(start > 0, `${name} missing`);
    return code.slice(start, code.indexOf("\n}", start));
  };
  assert.equal(code.match(/A_TimeIdle/g)?.length, 1, "A_TimeIdle may only confirm that the display is still off");
  const screenOff = body("UsageMonitorScreenIsOff");
  assert.match(screenOff, /if \(!usageMonitorScreenOffTick \|\|[^\n]*\n\s*return false/);
  assert.match(screenOff, /A_TimeIdle >= A_TickCount - usageMonitorScreenOffTick/);
  assert.match(body("UsageMonitorDesiredIdleTier"), /UsageMonitorScreenIsOff\(\)\)\n\s*return "away"/);
  assert.match(body("ShowUsageMonitorPopup"), /UsageMonitorEnsureDisplayNotify\(\)/);
});
