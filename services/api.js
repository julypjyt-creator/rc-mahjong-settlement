"use strict";
/**
 * API 封装层
 * 统一处理云函数调用
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.callCloudFunction = callCloudFunction;
exports.login = login;
exports.createRoom = createRoom;
exports.joinRoom = joinRoom;
exports.dissolveRoom = dissolveRoom;
exports.selectSeat = selectSeat;
exports.submitHanchan = submitHanchan;
exports.confirmHanchan = confirmHanchan;
/**
 * 通用云函数调用封装
 */
async function callCloudFunction(name, data) {
    const res = await wx.cloud.callFunction({
        name,
        data,
    });
    const result = res.result;
    if (!(result === null || result === void 0 ? void 0 : result.success)) {
        const msg = (result === null || result === void 0 ? void 0 : result.message) || `云函数 ${name} 调用失败`;
        throw new Error(msg);
    }
    return result.data;
}
/**
 * 登录
 */
function login(code) {
    return callCloudFunction('login', { code });
}
/**
 * 创建房间
 */
function createRoom(rules) {
    return callCloudFunction('createRoom', { rules });
}
/**
 * 加入房间
 */
function joinRoom(code) {
    return callCloudFunction('joinRoom', { code });
}
/**
 * 解散房间
 */
function dissolveRoom(roomId) {
    return callCloudFunction('dissolveRoom', { roomId });
}
/**
 * 选择座位
 */
function selectSeat(roomId, seat) {
    return callCloudFunction('selectSeat', { roomId, seat });
}
/**
 * 提交半庄录入
 */
function submitHanchan(data) {
    return callCloudFunction('submitHanchan', data);
}
/**
 * 确认半庄结算
 */
function confirmHanchan(hanchanId) {
    return callCloudFunction('confirmHanchan', { hanchanId });
}
