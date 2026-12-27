// node --test test/vk-to-code.test.mjs
// 用 Node 24 原生 TS 类型剥离直接导入 vk-to-code.ts（零依赖）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {vkToDomCode} from '../src/utils/vk-to-code.ts';

test('右 Shift：分侧 VK 0xA1 即使 scan=0 也能映射', () => {
  assert.equal(vkToDomCode(0xa1, 0, false), 'ShiftRight');
  assert.equal(vkToDomCode(0xa1, 0x36, false), 'ShiftRight');
});

test('右 Shift：extended 被误标 / scan 带 E0 高位也能映射', () => {
  assert.equal(vkToDomCode(0xa1, 0x36, true), 'ShiftRight');
  assert.equal(vkToDomCode(0xa1, 0xe036, false), 'ShiftRight');
});

test('泛用 VK 0x10 + scan 0x36 → ShiftRight（不能误成左 Shift）', () => {
  assert.equal(vkToDomCode(0x10, 0x36, false), 'ShiftRight');
  assert.equal(vkToDomCode(0x10, 0x2a, false), 'ShiftLeft');
});

test('分侧 VK：左 Shift / 左右 Ctrl / Alt', () => {
  assert.equal(vkToDomCode(0xa0, 0x2a, false), 'ShiftLeft');
  assert.equal(vkToDomCode(0xa2, 0x1d, false), 'ControlLeft');
  assert.equal(vkToDomCode(0xa3, 0x1d, true), 'ControlRight');
  assert.equal(vkToDomCode(0xa4, 0x38, false), 'AltLeft');
  assert.equal(vkToDomCode(0xa5, 0x38, true), 'AltRight');
});

test('普通字母/扩展键不受影响', () => {
  assert.equal(vkToDomCode(0x41, 0x1e, false), 'KeyA');
  assert.equal(vkToDomCode(0x2d, 0x52, true), 'Insert');
  assert.equal(vkToDomCode(0x2e, 0x53, true), 'Delete');
  assert.equal(vkToDomCode(0x2e, 0x53, false), 'NumpadDecimal');
  assert.equal(vkToDomCode(0x26, 0x48, true), 'ArrowUp');
  assert.equal(vkToDomCode(0x1c, 0x1c, true), 'NumpadEnter');
});

test('NumLock / Pause 特判与未知键', () => {
  assert.equal(vkToDomCode(0x90, 0x45, false), 'NumLock');
  assert.equal(vkToDomCode(0x13, 0x45, false), 'Pause');
  assert.equal(vkToDomCode(0xfe, 0x7f, false), '');
});
