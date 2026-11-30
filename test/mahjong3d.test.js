"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const componentPath = path.join(root, "components/mahjong-3d/index.js");
const source = fs.readFileSync(componentPath, "utf8");

function loadComponent() {
    let definition = null;
    const evaluate = new Function("require", "Component", source);
    evaluate(
        function (request) {
            if (request === "../../utils/characters") {
                return require(path.join(root, "utils/characters.js"));
            }
            throw new Error("Unexpected require: " + request);
        },
        function (config) {
            definition = config;
        }
    );
    assert(definition, "Component definition should be captured");
    return definition;
}

function member(index, characterId) {
    return {
        userId: "user-" + index,
        nickname: "玩家" + index,
        totalScore: [120, -30, 0, 85][index],
        characterId,
    };
}

function instantiate(definition, room) {
    const ctx = {
        data: {
            room,
            spin: 0,
            seats: [],
        },
        setData: function (patch) {
            Object.assign(this.data, patch);
        },
        triggerEvent: function () {},
    };
    Object.keys(definition.methods || {}).forEach(function (name) {
        ctx[name] = definition.methods[name];
    });
    return ctx;
}

const definition = loadComponent();
assert.strictEqual(typeof definition.properties, "object", "3D component must expose properties");
assert.strictEqual(typeof definition.lifetimes, "object", "3D component must expose lifetimes");
assert.strictEqual(typeof definition.methods, "object", "3D component must expose methods");

const room = {
    id: "room-7635",
    code: "7635",
    hanchanCount: 5,
    memberScores: [0, 1, 2, 3].map(function (index) {
        return member(index, null);
    }),
};

const page = instantiate(definition, room);
page.syncView();
assert.strictEqual(page.data.seats.length, 4, "Four members should create four seats");
page.data.seats.forEach(function (seat, index) {
    assert.strictEqual(seat.filled, true, "Seat " + index + " should be filled");
    assert.strictEqual(seat.nickname, "玩家" + index);
    assert.strictEqual(seat.characterId, "default", "Unselected members must fall back to the default character");
    assert.strictEqual(seat.character.id, "default");
    assert(seat.shortId && seat.shortId !== "----", "Seat should expose a short player id");
    assert(seat.mood, "Seat should expose a mood");
});

const partial = instantiate(definition, {
    id: "room-partial",
    code: "1234",
    hanchanCount: 0,
    memberScores: [member(0, "fox")],
});
partial.syncView();
assert.strictEqual(partial.data.seats.length, 4, "The table should always contain four slots");
assert.strictEqual(partial.data.seats[0].characterId, "fox", "Selected characters must be preserved");
assert.strictEqual(partial.data.seats[1].filled, false, "Missing members should remain empty seats");

console.log("PASS 3D component is registered with Component API");
console.log("PASS 4 members render with default characters when characterId is empty");
console.log("PASS selected characters stay intact and missing seats stay empty");
console.log("\n3 mahjong-3d tests passed.");
