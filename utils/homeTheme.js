"use strict";
Object.defineProperty(exports, "__esModule", { value: true });

const HOME_THEME_STORAGE_KEY = 'homeTheme';
const TAB_ITEMS = ['home', 'history', 'lobby', 'stats'];
const HOME_THEME_CHROME = {
    classic: {
        navBackground: '#F5F5F5',
        navFront: '#000000',
        pageBackground: '#F7FAF7',
        tabBar: {
            color: '#999999',
            selectedColor: '#333333',
            backgroundColor: '#FFFFFF',
            borderStyle: 'black',
            iconRoot: 'assets/icons',
        },
    },
    noir: {
        navBackground: '#111820',
        navFront: '#FFFFFF',
        pageBackground: '#111820',
        tabBar: {
            color: '#7D8792',
            selectedColor: '#D8B878',
            backgroundColor: '#171F28',
            borderStyle: 'black',
            iconRoot: 'assets/icons/themes/noir',
        },
    },
    wabi: {
        navBackground: '#F3F0E7',
        navFront: '#000000',
        pageBackground: '#F3F0E7',
        tabBar: {
            color: '#819088',
            selectedColor: '#1F5546',
            backgroundColor: '#FFFDF8',
            borderStyle: 'black',
            iconRoot: 'assets/icons/themes/wabi',
        },
    },
};
exports.HOME_THEME_STORAGE_KEY = HOME_THEME_STORAGE_KEY;
exports.HOME_THEME_CHROME = HOME_THEME_CHROME;

function normalizeHomeTheme(theme) {
    return Object.prototype.hasOwnProperty.call(HOME_THEME_CHROME, theme) ? theme : 'classic';
}
exports.normalizeHomeTheme = normalizeHomeTheme;

function getStoredHomeTheme(wxApi) {
    try {
        return normalizeHomeTheme(wxApi.getStorageSync(HOME_THEME_STORAGE_KEY));
    }
    catch (err) {
        console.warn('[homeTheme] read failed:', err);
        return 'classic';
    }
}
exports.getStoredHomeTheme = getStoredHomeTheme;

function applyHomeNavigationTheme(theme, wxApi) {
    const chrome = HOME_THEME_CHROME[normalizeHomeTheme(theme)];
    wxApi.setNavigationBarColor({
        backgroundColor: chrome.navBackground,
        frontColor: chrome.navFront,
    });
    wxApi.setBackgroundColor({
        backgroundColor: chrome.pageBackground,
        backgroundColorTop: chrome.pageBackground,
        backgroundColorBottom: chrome.pageBackground,
    });
}
exports.applyHomeNavigationTheme = applyHomeNavigationTheme;

function applyHomeTabBarTheme(theme, wxApi) {
    const tabBar = HOME_THEME_CHROME[normalizeHomeTheme(theme)].tabBar;
    wxApi.setTabBarStyle({
        color: tabBar.color,
        selectedColor: tabBar.selectedColor,
        backgroundColor: tabBar.backgroundColor,
        borderStyle: tabBar.borderStyle,
    });
    TAB_ITEMS.forEach(function (name, index) {
        wxApi.setTabBarItem({
            index,
            iconPath: tabBar.iconRoot + '/' + name + '.png',
            selectedIconPath: tabBar.iconRoot + '/' + name + '-active.png',
        });
    });
}
exports.applyHomeTabBarTheme = applyHomeTabBarTheme;

function applyHomeThemeChrome(theme, wxApi) {
    applyHomeNavigationTheme(theme, wxApi);
    applyHomeTabBarTheme(theme, wxApi);
}
exports.applyHomeThemeChrome = applyHomeThemeChrome;

function syncHomeTabBarTheme(wxApi) {
    applyHomeTabBarTheme(getStoredHomeTheme(wxApi), wxApi);
}
exports.syncHomeTabBarTheme = syncHomeTabBarTheme;

function syncHomePageTheme(wxApi) {
    const theme = getStoredHomeTheme(wxApi);
    applyHomeThemeChrome(theme, wxApi);
    return theme;
}
exports.syncHomePageTheme = syncHomePageTheme;

/** 二级页：同步页面主题与顶部导航，不修改底部 TabBar */
function bindContentPageTheme(page, wxApi) {
    const theme = getStoredHomeTheme(wxApi);
    if (page.data.homeTheme !== theme) {
        page.setData({ homeTheme: theme });
    }
    applyHomeNavigationTheme(theme, wxApi);
    return theme;
}
exports.bindContentPageTheme = bindContentPageTheme;
