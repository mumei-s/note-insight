// ==UserScript==
// @name         INSIGHT 運営者用 note 操作
// @namespace    https://mumei-s.github.io/note-insight/owner-actions
// @version      1.5.20
// @description  ss_yr の INSIGHT と note のログインを確認して、選んだ記事・クリエイターに操作します。
// @match        https://mumei-s.github.io/note-insight/
// @match        https://mumei-s.github.io/note-insight/?*
// @match        https://mumei-s.github.io/note-insight/index.html
// @match        https://mumei-s.github.io/note-insight/index.html?*
// @match        https://note.com/*
// @require      https://mumei-s.github.io/note-insight/insight-owner-handoff-v1.js?v=140
// @require      https://mumei-s.github.io/note-insight/insight-owner-session-v1.js?v=121
// @require      https://mumei-s.github.io/note-insight/insight-owner-wake-v1.js?v=102
// @require      https://mumei-s.github.io/note-insight/insight-owner-device-v1.js?v=121
// @require      https://mumei-s.github.io/note-insight/insight-owner-actions-runtime-v2.js?v=165
// @noframes
// @connect      note.com
// @connect      xxhaerjvrgmnadxjqetz.supabase.co
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.addValueChangeListener
// @grant        GM.removeValueChangeListener
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @updateURL    https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @downloadURL  https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @run-at       document-start
// ==/UserScript==

globalThis.InsightOwnerActions?.install("standalone");

