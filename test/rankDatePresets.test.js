"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { RANK_DATE_PRESETS, buildRankingDatePreset } = require("../utils/datePresets");

const root = path.resolve(__dirname, "..");
let passed = 0;

function test(name, fn) {
    fn();
    passed += 1;
    console.log("PASS " + name);
}

// 北京时间 2026-11-28 19:40
const now = Date.UTC(2026, 10, 28, 11, 40, 0);

test("offers month, last month, week and year presets", function () {
    assert.deepStrictEqual(RANK_DATE_PRESETS.map(function (item) { return item.label; }), ["本月", "上月", "本周", "今年"]);
});

test("builds current month until today", function () {
    assert.deepStrictEqual(buildRankingDatePreset("month", now), {
        startDate: "2026-11-01",
        startTime: "00:00",
        endDate: "2026-11-28",
        endTime: "23:59",
    });
});

test("builds the complete previous month", function () {
    assert.deepStrictEqual(buildRankingDatePreset("lastMonth", now), {
        startDate: "2026-10-01",
        startTime: "00:00",
        endDate: "2026-10-31",
        endTime: "23:59",
    });
});

test("builds current week from Monday until today", function () {
    assert.deepStrictEqual(buildRankingDatePreset("week", now), {
        startDate: "2026-11-23",
        startTime: "00:00",
        endDate: "2026-11-28",
        endTime: "23:59",
    });
});

test("builds current year from January 1", function () {
    assert.deepStrictEqual(buildRankingDatePreset("year", now), {
        startDate: "2026-01-01",
        startTime: "00:00",
        endDate: "2026-11-28",
        endTime: "23:59",
    });
});

test("handles new-year and leap-month boundaries", function () {
    // 北京时间 2026-01-01 00:30
    const newYear = Date.UTC(2025, 11, 31, 16, 30, 0);
    assert.strictEqual(buildRankingDatePreset("lastMonth", newYear).startDate, "2025-12-01");
    assert.strictEqual(buildRankingDatePreset("lastMonth", newYear).endDate, "2025-12-31");
    assert.strictEqual(buildRankingDatePreset("week", newYear).startDate, "2025-12-29");
    assert.strictEqual(buildRankingDatePreset("year", newYear).startDate, "2026-01-01");

    // 北京时间 2024-03-01 10:00
    const leap = Date.UTC(2024, 2, 1, 2, 0, 0);
    assert.strictEqual(buildRankingDatePreset("lastMonth", leap).startDate, "2024-02-01");
    assert.strictEqual(buildRankingDatePreset("lastMonth", leap).endDate, "2024-02-29");
});

test("wires the ranking-only dropdown to a fresh ranking query", function () {
    const wxml = fs.readFileSync(path.join(root, "pages/stats/index.wxml"), "utf8");
    const js = fs.readFileSync(path.join(root, "pages/stats/index.js"), "utf8");
    assert(wxml.includes('wx:if="{{activeTab === \'ranking\'}}" class="rank-date-preset-wrap"'));
    assert(wxml.includes('bindtap="onToggleRankPreset"'));
    assert(wxml.includes('catchtap="onSelectRankPreset"'));
    assert(!wxml.includes('rank-date-preset-mask'), "The click-blocking overlay must stay removed");
    assert(!wxml.includes('filter-range-group'), "Date pickers must keep their original layout");
    assert(js.includes("onToggleRankPreset()"));
    assert(js.includes("onSelectRankPreset(e)"));
    assert(js.includes("this.loadRanking();"));
    assert(js.includes("rankPresetActive: ''"));
});

test("selecting a preset updates both ends and reloads ranking immediately", function () {
    const source = fs.readFileSync(path.join(root, "pages/stats/index.js"), "utf8");
    let definition = null;
    const fixedRange = {
        startDate: "2026-11-01",
        startTime: "00:00",
        endDate: "2026-11-28",
        endTime: "23:59",
    };
    new Function("require", "Page", "exports", source)(
        function (request) {
            if (request === "../../services/auth") return { waitForLogin: function () {} };
            if (request === "../../utils/homeTheme") {
                return { syncHomePageTheme: function () { return "classic"; }, applyHomeNavigationTheme: function () {} };
            }
            if (request === "../../utils/datePresets") {
                return { RANK_DATE_PRESETS: RANK_DATE_PRESETS, buildRankingDatePreset: function () { return fixedRange; } };
            }
            throw new Error("Unexpected require: " + request);
        },
        function (config) {
            definition = config;
        },
        {}
    );
    assert(definition);

    let reloads = 0;
    const page = {
        data: Object.assign({}, definition.data, {
            activeTab: "ranking",
            filterStartDate: "",
            filterEndDate: "",
            rankPresetOpen: true,
            rankPresetActive: "",
        }),
        setData: function (patch, callback) {
            Object.assign(this.data, patch);
            if (callback) callback();
        },
    };
    Object.keys(definition).forEach(function (key) {
        if (typeof definition[key] === "function") page[key] = definition[key];
    });
    page.loadRanking = function () { reloads += 1; };
    page.onSelectRankPreset({ currentTarget: { dataset: { preset: "month" } } });
    assert.strictEqual(page.data.filterStartDate, "2026-11-01");
    assert.strictEqual(page.data.filterStartTime, "00:00");
    assert.strictEqual(page.data.filterEndDate, "2026-11-28");
    assert.strictEqual(page.data.filterEndTime, "23:59");
    assert.strictEqual(page.data.rankPresetActive, "本月");
    assert.strictEqual(page.data.rankPresetOpen, false);
    const params = page._getFilterParams();
    assert.strictEqual(params.startTime, new Date("2026-11-01T00:00:00+08:00").getTime());
    assert.strictEqual(params.endTime, new Date("2026-11-28T23:59:00+08:00").getTime());
    assert.strictEqual(reloads, 1, "Ranking must reload exactly once after selecting a preset");
});

console.log("\n" + passed + " ranking date preset tests passed.");
