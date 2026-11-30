"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function loadPage(relativePath, wx) {
    const filename = path.join(root, relativePath);
    const code = fs.readFileSync(filename, "utf8");
    let definition = null;
    const exportsObject = {};
    const requireStub = function (request) {
        if (request === "../../services/auth") {
            return { waitForLogin: async function () { return null; } };
        }
        if (request === "../../utils/index") {
            return {
                formatDate: function () { return ""; },
                formatScore: function (score) { return String(score); },
            };
        }
        if (request === "../../utils/homeTheme") {
            return require(path.join(root, "utils/homeTheme.js"));
        }
        throw new Error("Unexpected require: " + request);
    };
    const evaluate = new Function("require", "exports", "Page", "wx", "getApp", code);
    evaluate(
        requireStub,
        exportsObject,
        function (config) { definition = config; },
        wx,
        function () { return { getCurrentUser: function () { return null; } }; }
    );
    assert(definition, "Page definition should be captured: " + relativePath);
    return definition;
}

function instantiate(definition) {
    const page = Object.assign({}, definition);
    page.data = Object.assign({}, definition.data);
    page.setData = function (patch) {
        Object.assign(this.data, patch);
    };
    return page;
}

function createHomeWx(storage, calls) {
    calls.tabStyle = calls.tabStyle || [];
    calls.tabItems = calls.tabItems || [];
    return {
        getStorageSync: function (key) { return storage[key] || ""; },
        setStorageSync: function (key, value) {
            storage[key] = value;
            calls.storageWrites += 1;
        },
        setNavigationBarColor: function (options) { calls.navigation.push(options); },
        setBackgroundColor: function (options) { calls.background.push(options); },
        setTabBarStyle: function (options) { calls.tabStyle.push(options); },
        setTabBarItem: function (options) { calls.tabItems.push(options); },
        showActionSheet: function (options) {
            calls.actionSheet = options;
            options.success({ tapIndex: 2 });
        },
        cloud: {
            callFunction: async function () {
                calls.cloud += 1;
                throw new Error("Theme switching must not call cloud functions");
            },
        },
    };
}

function reservationItem(id, mine, joined) {
    return {
        id,
        mine,
        joined,
        playDate: "2026-11-13",
        startTime: "19:30",
        endTime: "23:30",
        creator: { nickname: "发起人" + id },
        joinedUsers: [],
    };
}

function createReservationWx(list, titles) {
    return {
        setNavigationBarTitle: function (options) { titles.push(options.title); },
        cloud: {
            callFunction: async function () {
                return {
                    result: {
                        success: true,
                        data: { today: "2026-11-13", myUserId: "u1", list },
                    },
                };
            },
        },
    };
}

test("restores a valid saved theme and applies navigation chrome", function () {
    const storage = { homeTheme: "noir" };
    const calls = { navigation: [], background: [], storageWrites: 0, cloud: 0 };
    const definition = loadPage("pages/index/index.js", createHomeWx(storage, calls));
    const page = instantiate(definition);
    page.initHomeTheme();
    assert.strictEqual(page.data.homeTheme, "noir");
    assert.strictEqual(calls.navigation[0].backgroundColor, "#111820");
    assert.strictEqual(calls.navigation[0].frontColor, "#FFFFFF");
    assert.strictEqual(calls.tabStyle[0].backgroundColor, "#171F28");
    assert.strictEqual(calls.tabStyle[0].selectedColor, "#D8B878");
    assert.strictEqual(calls.tabItems.length, 4);
    assert.strictEqual(calls.tabItems[0].selectedIconPath, "assets/icons/themes/noir/home-active.png");
});

test("switches themes, persists locally, and performs no cloud request", function () {
    const storage = {};
    const calls = { navigation: [], background: [], storageWrites: 0, cloud: 0 };
    const definition = loadPage("pages/index/index.js", createHomeWx(storage, calls));
    const page = instantiate(definition);
    page.onOpenHomeThemeSwitcher();
    assert.deepStrictEqual(calls.actionSheet.itemList, ["经典版", "墨金竞技", "竹白道场"]);
    assert.strictEqual(page.data.homeTheme, "wabi");
    assert.strictEqual(storage.homeTheme, "wabi");
    assert.strictEqual(calls.storageWrites, 1);
    assert.strictEqual(calls.cloud, 0);
    assert.strictEqual(calls.tabStyle[0].backgroundColor, "#FFFDF8");
    assert.strictEqual(calls.tabStyle[0].selectedColor, "#1F5546");
    assert.strictEqual(calls.tabItems[3].iconPath, "assets/icons/themes/wabi/stats.png");
    page.setHomeTheme("wabi");
    assert.strictEqual(calls.storageWrites, 1, "Selecting the active theme should be a no-op");
});

test("falls back to classic for invalid values and resets chrome on hide", function () {
    const storage = { homeTheme: "unknown" };
    const calls = { navigation: [], background: [], storageWrites: 0, cloud: 0 };
    const definition = loadPage("pages/index/index.js", createHomeWx(storage, calls));
    const page = instantiate(definition);
    page.initHomeTheme();
    assert.strictEqual(page.data.homeTheme, "classic");
    page.setHomeTheme("noir");
    const tabStyleCount = calls.tabStyle.length;
    page.onHide();
    assert.strictEqual(calls.navigation[calls.navigation.length - 1].backgroundColor, "#F5F5F5");
    assert.strictEqual(calls.tabStyle.length, tabStyleCount, "Leaving home must not reset the themed tab bar");
});

test("keeps every named homepage tap handler implemented", function () {
    const wx = createHomeWx({}, { navigation: [], background: [], storageWrites: 0, cloud: 0 });
    const definition = loadPage("pages/index/index.js", wx);
    const wxml = fs.readFileSync(path.join(root, "pages/index/index.wxml"), "utf8");
    const handlers = new Set();
    const pattern = /(?:bindtap|catchtap)="([A-Za-z_][A-Za-z0-9_]*)"/g;
    let match;
    while ((match = pattern.exec(wxml))) {
        handlers.add(match[1]);
    }
    handlers.forEach(function (handler) {
        assert.strictEqual(typeof definition[handler], "function", "Missing homepage handler: " + handler);
    });
    assert(handlers.has("onOpenHomeThemeSwitcher"));
    assert(handlers.has("onNavigateMyReservations"));
});

test("provides three theme options and four new-theme quick actions in one shared layout", function () {
    const wxml = fs.readFileSync(path.join(root, "pages/index/index.wxml"), "utf8");
    const js = fs.readFileSync(path.join(root, "pages/index/index.js"), "utf8");
    ["经典版", "墨金竞技", "竹白道场"].forEach(function (label) {
        assert(js.includes("'" + label + "'"));
    });
    ["onNavigateCreateRoom", "onNavigateJoinRoom", "onNavigateReservation", "onNavigateMyReservations"].forEach(function (handler) {
        assert(wxml.includes('bindtap="' + handler + '"'));
    });
    assert(wxml.includes('bindtap="onOpenHomeThemeSwitcher"'));
    assert(wxml.includes('class="home-theme-entry"'));
    assert(!wxml.includes("home-theme-switcher"), "The full-width theme switcher should stay removed");
    assert(wxml.includes("home-theme-{{homeTheme}}"));
    assert(!wxml.includes('class="home-brand"'), "New themes should not render the removed brand title block");
});

test("keeps the classic quick layout and scopes both new visual themes", function () {
    const wxss = fs.readFileSync(path.join(root, "pages/index/index.wxss"), "utf8");
    assert(wxss.includes(".home-theme-classic .my-reservation-quick"));
    assert(wxss.includes(".container.home-theme-noir"));
    assert(wxss.includes(".container.home-theme-wabi"));
    assert(wxss.includes(".home-theme-entry"));
    assert(wxss.includes("right: 24rpx"));
    assert(wxss.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"));
});

test("maps all three tab bar palettes and keeps classic assets unchanged", function () {
    const theme = require(path.join(root, "utils/homeTheme.js"));
    const expected = {
        classic: { backgroundColor: "#FFFFFF", selectedColor: "#333333", iconRoot: "assets/icons" },
        noir: { backgroundColor: "#171F28", selectedColor: "#D8B878", iconRoot: "assets/icons/themes/noir" },
        wabi: { backgroundColor: "#FFFDF8", selectedColor: "#1F5546", iconRoot: "assets/icons/themes/wabi" },
    };
    Object.keys(expected).forEach(function (name) {
        const calls = { navigation: [], background: [], storageWrites: 0, cloud: 0 };
        const wx = createHomeWx({}, calls);
        theme.applyHomeTabBarTheme(name, wx);
        assert.strictEqual(calls.tabStyle[0].backgroundColor, expected[name].backgroundColor);
        assert.strictEqual(calls.tabStyle[0].selectedColor, expected[name].selectedColor);
        assert.strictEqual(calls.tabItems.length, 4);
        calls.tabItems.forEach(function (item, index) {
            assert.strictEqual(item.index, index);
            assert(item.iconPath.indexOf(expected[name].iconRoot + "/") === 0);
            assert(fs.existsSync(path.join(root, item.iconPath)), "Missing tab icon: " + item.iconPath);
            assert(fs.existsSync(path.join(root, item.selectedIconPath)), "Missing selected tab icon: " + item.selectedIconPath);
        });
    });
});

test("applies the saved full-page theme on every secondary tab", function () {
    ["pages/history/index", "pages/lobby/index", "pages/stats/index"].forEach(function (base) {
        const source = fs.readFileSync(path.join(root, base + ".js"), "utf8");
        const wxml = fs.readFileSync(path.join(root, base + ".wxml"), "utf8");
        const wxss = fs.readFileSync(path.join(root, base + ".wxss"), "utf8");
        assert(source.includes("require('../../utils/homeTheme')"), base + " should use the shared theme helper");
        assert(source.includes("syncHomePageTheme(wx)"), base + " should sync the full theme in onShow");
        assert(source.includes("homeTheme: 'classic'"), base + " should default to classic");
        assert(source.includes("applyHomeNavigationTheme('classic', wx)"), base + " should not leak themed navigation into detail pages");
        assert(wxml.includes('class="container home-theme-{{homeTheme}}"'), base + " should expose the theme on its root node");
        assert(wxss.includes(".container.home-theme-noir"), base + " should include noir content styling");
        assert(wxss.includes(".container.home-theme-wabi"), base + " should include wabi content styling");
    });
});

test("keeps score semantics and themes the visible stats canvas labels", function () {
    ["pages/history/index.wxss", "pages/lobby/index.wxss"].forEach(function (filename) {
        const wxss = fs.readFileSync(path.join(root, filename), "utf8");
        assert(wxss.includes(".home-theme-noir .score-num.pos"));
        assert(wxss.includes(".home-theme-noir .score-num.neg"));
        assert(wxss.includes(".home-theme-wabi .score-num.pos"));
        assert(wxss.includes(".home-theme-wabi .score-num.neg"));
    });
    const stats = fs.readFileSync(path.join(root, "pages/stats/index.js"), "utf8");
    assert(stats.includes("this.data.homeTheme === 'noir' ? '#C3C9CF'"));
    assert(stats.includes("this.drawPieChart()"));
    const wxss = fs.readFileSync(path.join(root, "pages/stats/index.wxss"), "utf8");
    [".ach-modal-card", ".equip-modal-card", ".tg-tile-card.special.selectable.selected", ".rn-card"].forEach(function (selector) {
        assert(wxss.includes(".home-theme-noir " + selector), "Missing noir coverage: " + selector);
        assert(wxss.includes(".home-theme-wabi " + selector), "Missing wabi coverage: " + selector);
    });
});

test("binds content-page themes without touching tab bar state", function () {
    const theme = require(path.join(root, "utils/homeTheme.js"));
    const storage = { homeTheme: "noir" };
    const calls = { navigation: [], background: [], storageWrites: 0, cloud: 0 };
    const wx = createHomeWx(storage, calls);
    const page = {
        data: { homeTheme: "classic" },
        setData: function (patch) { Object.assign(this.data, patch); },
    };
    theme.bindContentPageTheme(page, wx);
    assert.strictEqual(page.data.homeTheme, "noir");
    assert.strictEqual(calls.navigation[0].backgroundColor, "#111820");
    assert.strictEqual(calls.tabStyle.length, 0, "Detail pages must not modify tab bar icons");
});

test("themes the reservation and other high-frequency drill-down pages", function () {
    const pages = {
        "pages/reservation/index": "container",
        "pages/reservationCreate/index": "container",
        "pages/reservationPoster/index": "container",
        "pages/tableFee/index": "tf-page",
        "pages/hanchanResult/index": "container",
        "pages/createRoom/index": "container",
        "pages/joinRoom/index": "container",
        "pages/profile/index": "container",
        "pages/achievementLibrary/index": "page-container",
        "pages/avatar-frames/index": "container",
        "pages/fortuneCollection/index": "container",
        "pages/handRecords/index": "hr-page",
    };
    Object.keys(pages).forEach(function (base) {
        const source = fs.readFileSync(path.join(root, base + ".js"), "utf8");
        const wxml = fs.readFileSync(path.join(root, base + ".wxml"), "utf8");
        assert(source.includes("bindContentPageTheme"), base + " should bind the shared content-page theme");
        assert(source.includes("homeTheme: 'classic'"), base + " should initialize the theme state");
        assert(wxml.includes(pages[base] + " home-theme-{{homeTheme}}"), base + " should expose the theme on its root");
    });
    const reservation = fs.readFileSync(path.join(root, "pages/reservation/index.wxml"), "utf8");
    const tableFee = fs.readFileSync(path.join(root, "pages/tableFee/index.wxml"), "utf8");
    assert(reservation.includes("dt-overlay home-theme-{{homeTheme}}"));
    assert(tableFee.includes("tf-overlay home-theme-{{homeTheme}}"));
    ["pages/room/index", "pages/hanchanInput/index"].forEach(function (base) {
        const source = fs.readFileSync(path.join(root, base + ".js"), "utf8");
        const wxml = fs.readFileSync(path.join(root, base + ".wxml"), "utf8");
        assert(source.includes("bindContentPageTheme"));
        assert(wxml.includes("'home-theme-' + homeTheme"), base + " should keep the 1234 room theme mutually exclusive");
    });
    const roomWxml = fs.readFileSync(path.join(root, "pages/room/index.wxml"), "utf8");
    assert(roomWxml.includes("isDarkRoom || homeTheme === 'noir'"), "Noir room must open the dark bonus keyboard");
    const shared = fs.readFileSync(path.join(root, "styles/home-page-theme.wxss"), "utf8");
    [".rsv-card", ".dt-sheet", ".tf-card", ".tf-sheet", ".rank-row.rank-1"].forEach(function (selector) {
        assert(shared.includes(".home-theme-noir " + selector), "Missing drill-down noir style: " + selector);
        assert(shared.includes(".home-theme-wabi " + selector), "Missing drill-down wabi style: " + selector);
    });
    [".bonus-trigger", ".btn-hanchan", ".gt-header", ".gt-avatar-placeholder"].forEach(function (selector) {
        assert(shared.includes(".home-theme-noir " + selector), "Missing room noir style: " + selector);
        assert(shared.includes(".home-theme-wabi " + selector), "Missing room wabi style: " + selector);
    });
});

test("filters my reservations without changing the public reservation list", async function () {
    const source = [
        reservationItem("r1", true, true),
        reservationItem("r2", false, true),
        reservationItem("r3", false, false),
    ];
    const titles = [];
    const definition = loadPage("pages/reservation/index.js", createReservationWx(source, titles));
    const minePage = instantiate(definition);
    minePage.onLoad({ filter: "mine" });
    await minePage.loadList();
    assert.strictEqual(minePage.data.onlyMine, true);
    assert.deepStrictEqual(minePage.data.list.map(function (item) { return item.id; }), ["r1", "r2"]);
    assert.deepStrictEqual(titles, ["我的预约"]);

    const publicPage = instantiate(definition);
    publicPage.onLoad({});
    await publicPage.loadList();
    assert.strictEqual(publicPage.data.onlyMine, false);
    assert.strictEqual(publicPage.data.list.length, 3);
});

test("keeps every named reservation tap handler implemented", function () {
    const definition = loadPage("pages/reservation/index.js", createReservationWx([], []));
    const wxml = fs.readFileSync(path.join(root, "pages/reservation/index.wxml"), "utf8");
    const pattern = /(?:bindtap|catchtap)="([A-Za-z_][A-Za-z0-9_]*)"/g;
    let match;
    while ((match = pattern.exec(wxml))) {
        assert.strictEqual(typeof definition[match[1]], "function", "Missing reservation handler: " + match[1]);
    }
});

(async function run() {
    let passed = 0;
    for (const item of tests) {
        await item.fn();
        passed += 1;
        console.log("PASS " + item.name);
    }
    console.log("\n" + passed + " home theme and reservation tests passed.");
})().catch(function (error) {
    console.error(error);
    process.exitCode = 1;
});
