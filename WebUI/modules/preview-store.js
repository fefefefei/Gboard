import { isNative } from './environment.js';
import { DEFAULT_TAG_COLORS } from './icons.js';

const SIM_NOW_BASE = new Date('2026-12-02T15:40:00').getTime();
const SIM_LOAD_TS = Date.now();
const simNow = () => isNative ? new Date() : new Date(SIM_NOW_BASE + (Date.now() - SIM_LOAD_TS) + previewClock.simOffset);

function createSeedStore() {
  return {
    tags: [
      { id: 'default', color: '#8E8E93', icon: 'circle', isDefault: true },
      { id: 'health', color: '#34C759', icon: 'activity' },
      { id: 'writing', color: '#3898FF', icon: 'pen' },
      { id: 'daily', color: '#E5A910', icon: 'home' }
    ],
    tagColors: [...DEFAULT_TAG_COLORS],
    rules: [
      {
        id: 'r0', title: '晨间补水与维生素', tagId: 'health',
        defaultNote: '空腹温水 300ml', schedule: { kind: 'daily', time: '07:30' },
        reminderLevel: 'alert', status: 'active', createdAt: '2026-11-08T07:30:00'
      },
      {
        id: 'r1', title: '早间服药', tagId: 'health',
        defaultNote: '温水送服，饭后 15 分钟', schedule: { kind: 'daily', time: '08:00' },
        reminderLevel: 'alert', status: 'active', createdAt: '2026-11-10T08:00:00'
      },
      {
        id: 'r2', title: '每日写作 30 分钟', tagId: 'writing',
        defaultNote: '先写草稿不回头改', schedule: { kind: 'daily', time: '10:00' },
        reminderLevel: 'alert', status: 'active', createdAt: '2026-11-12T09:00:00'
      },
      {
        id: 'r3', title: '晚间服药', tagId: 'health',
        defaultNote: '睡前 1 小时', schedule: { kind: 'daily', time: '21:00' },
        reminderLevel: 'alert', status: 'active', createdAt: '2026-11-10T08:00:00'
      },
      {
        id: 'r4', title: '周五桌面整理', tagId: 'daily',
        defaultNote: '归档下载目录与截图', schedule: { kind: 'weekly', weekdays: [5], time: '18:00' },
        reminderLevel: 'silent', status: 'active', createdAt: '2026-11-14T10:00:00'
      },
      {
        id: 'r5', title: '睡前拉伸', tagId: 'health',
        defaultNote: '肩颈与下背 10 分钟', schedule: { kind: 'daily', time: '22:30' },
        reminderLevel: 'silent', status: 'archived',
        createdAt: '2026-11-05T20:00:00', archivedAt: '2026-11-28T23:00:00'
      }
    ],
    events: [
      {
        id: 'e0', kind: 'scheduled', ruleId: 'r0', title: '晨间补水与维生素', tagId: 'health',
        note: '空腹温水 300ml',
        scheduledAt: '2026-12-02T07:30:00', reminderLevel: 'alert', status: 'completed',
        completedAt: '2026-12-02T07:38:00', createdAt: '2026-12-02T07:30:00'
      },
      {
        id: 'e1', kind: 'scheduled', ruleId: 'r1', title: '早间服药', tagId: 'health',
        note: '温水送服，饭后 15 分钟',
        scheduledAt: '2026-12-02T08:00:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-02T08:00:00'
      },
      {
        id: 'e2', kind: 'scheduled', ruleId: 'r2', title: '每日写作 30 分钟', tagId: 'writing',
        note: '先写草稿不回头改',
        scheduledAt: '2026-12-01T10:00:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-01T10:00:00'
      },
      {
        id: 'e3', kind: 'scheduled', ruleId: 'r2', title: '每日写作 30 分钟', tagId: 'writing',
        note: '今天重点收尾第三节结构',
        scheduledAt: '2026-12-02T10:00:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-02T10:00:00'
      },
      {
        id: 'e4', kind: 'scheduled', ruleId: 'r3', title: '晚间服药', tagId: 'health',
        note: '睡前 1 小时',
        scheduledAt: '2026-12-02T21:00:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-02T15:30:00'
      },
      {
        id: 'e5', kind: 'adhoc', title: '提交季度体检报销单', tagId: 'daily',
        note: '附电子发票 PDF',
        dueAt: '2026-12-01T18:00:00', remindAt: null, reminderLevel: 'alert', status: 'open',
        createdAt: '2026-11-30T14:20:00'
      },
      {
        id: 'e6', kind: 'adhoc', title: '整理周四论文终稿图注', tagId: 'writing',
        note: '核对图 3 坐标单位',
        dueAt: '2026-12-04T18:00:00', remindAt: '2026-12-04T09:30:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-02T11:00:00'
      },
      {
        id: 'e6b', kind: 'adhoc', title: '预约牙科复查', tagId: 'health',
        note: '确认周六上午号源',
        dueAt: '2026-12-03', remindAt: '2026-12-03T10:00:00', reminderLevel: 'alert', status: 'open',
        createdAt: '2026-12-02T13:10:00'
      },
      {
        id: 'e7', kind: 'adhoc', title: '更换咖啡机滤芯', tagId: 'default',
        note: '',
        dueAt: null, remindAt: null, reminderLevel: 'silent', status: 'open',
        createdAt: '2026-12-02T12:15:00'
      },
      {
        id: 'e7b', kind: 'adhoc', title: '整理书桌走线', tagId: 'daily',
        note: '贴魔术贴扎带',
        dueAt: null, remindAt: null, reminderLevel: 'silent', status: 'open',
        createdAt: '2026-12-02T14:05:00'
      },
      {
        id: 'e8', kind: 'adhoc', title: '晨间 5 公里慢跑', tagId: 'health',
        note: '配速稳在 5:35 区间',
        dueAt: null, remindAt: null, reminderLevel: 'silent', status: 'completed',
        completedAt: '2026-12-02T07:15:00', createdAt: '2026-12-02T06:10:00'
      },
      {
        id: 'e9', kind: 'adhoc', title: '回复导师邮件', tagId: 'writing',
        note: '确认周三组会时间',
        dueAt: '2026-12-02T12:00:00', remindAt: null, reminderLevel: 'alert', status: 'completed',
        completedAt: '2026-12-02T11:20:00', createdAt: '2026-12-02T09:00:00'
      },
      {
        id: 'e10', kind: 'adhoc', title: '旧键盘键帽清洗', tagId: 'daily',
        note: '晾干后装回',
        dueAt: null, remindAt: null, reminderLevel: 'silent', status: 'archived',
        archivedAt: '2026-11-30T20:00:00', createdAt: '2026-11-29T16:00:00'
      }
    ],
    prefs: {
      hotkey: '⌃⌥ Space',
      displayAnchor: '常驻显示器',
      archivePurgeDays: 0,
      theme: 'system',
      launchAtLogin: false
    }
  };
}

const previewClock = { simOffset: 0 };

export { simNow, createSeedStore, previewClock };
