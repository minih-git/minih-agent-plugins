/**
 * The plugin's own words, in the two languages the app ships.
 *
 * Every visible string in all three surfaces lives here — labels, buttons, the
 * tooltip on a disabled card, the sentence under an error code — because a plugin
 * page that prints English inside a Chinese app is a bug, and the only way to keep
 * that true across a sidebar, a board and an orb is to keep them in one table.
 *
 * Nothing else in `view/` may hard-code a sentence. The one exception the tests
 * know about: a stage, employee or project name the app itself reports is data,
 * not copy, so the board prints it as it arrived when this table has no label.
 */

const TEXT = {
  en: {
    title: "Super Agent",
    homeTitle: "Super Agent",
    boardTitle: "Task Board",
    orbTitle: "Super Agent",

    // Counters. "Running" is the in-flight column: working and waiting both.
    counts: {
      running: "Running",
      waiting: "Waiting on you",
      queued: "Queued",
      doneToday: "Finished today",
      doneTodayNote: "when the app recorded the stage it is in now",
    },

    // The seven stages the app reports, plus the archived row.
    stages: {
      queued: "Queued",
      working: "Working",
      waiting: "Waiting for another task",
      "person/answer": "Needs your answer",
      "person/accept": "Needs your review",
      blocked: "Blocked",
      failed: "Failed",
      archived: "Finished",
      unknown: "Unknown state",
    },

    columns: {
      queued: "Queued",
      active: "In progress",
      waiting: "Waiting on you",
      done: "Finished",
      collapse: "Collapse",
      expand: "Expand",
      waitingMark: "Waiting for another task",
    },

    time: {
      justNow: "just now",
      minutes: (n) => `${n} min ago`,
      hours: (n) => `${n} h ago`,
      days: (n) => `${n} d ago`,
      // How long the task has been in the stage it is in now, from the app's clock.
      stage: {
        justNow: "this stage just started",
        minutes: (n) => `${n} min in this stage`,
        hours: (n) => `${n} h in this stage`,
        days: (n) => `${n} d in this stage`,
      },
    },

    form: {
      heading: "Give an employee a task",
      quick: {
        label: "Or describe it in one sentence",
        placeholder: "e.g. Have Grace add the 0.9 changelog entry, read only, do not touch the code",
        generate: "Draft the task card",
        generating: "Drafting…",
        hint: "A model you pick in the settings turns this into the form below. You still press Start the task.",
        suggested: (reason) => `The model suggests: ${reason}`,
        suggestedLow: (reason) => `The model is unsure — check it: ${reason}`,
        noEmployee: "No employee matched this sentence. Pick one yourself.",
        filled: "Filled in from your sentence. Change anything before you send it.",
      },
      employee: "Employee",
      employeePick: "Choose an employee",
      employeeEmpty: "No employee has been hired yet. Hire one in the app first.",
      employeeBusy: "busy",
      employeeIdle: "free",
      employeeOpen: (n) => (n === 1 ? "1 open task" : `${n} open tasks`),
      employeeWaiting: (n) => (n === 1 ? "1 waiting on you" : `${n} waiting on you`),
      title: "Title",
      titlePlaceholder: "What should be done",
      prompt: "Instructions",
      promptPlaceholder: "Detail, constraints, where to look — the task starts as soon as you send it",
      project: "Project",
      projectHint: "Optional. The employee works in the project you pick.",
      projectNone: "No project",
      permission: "Permission ceiling",
      permissionReadOnly: "Read only",
      permissionAcceptEdits: "Accept edits",
      permissionHint: "Never more than the employee's own mode, and every risky step still asks you.",
      submit: "Start the task",
      submitting: "Starting…",
      draftSaved: "Draft kept",
    },

    list: {
      heading: "Tasks",
      all: "All states",
      search: "Search titles",
      searchClear: "Clear the search",
      onlyMine: "Only tasks this plugin created",
      allEmployees: "Every employee",
      empty: "No task yet. Send the first one above.",
      noMatch: "No task matches these filters.",
      groupEmpty: "No tasks",
      mine: "Started here",
      unassigned: "Unknown employee",
      groupCount: (n) => (n === 1 ? "1 task" : `${n} tasks`),
    },

    roster: {
      heading: "Employees",
      empty: "No employee has been hired yet.",
      busy: "busy",
      free: "free",
      open: (n) => (n === 1 ? "1 open" : `${n} open`),
      waiting: (n) => (n === 1 ? "1 waiting on you" : `${n} waiting on you`),
      duty: "Duty",
    },

    card: {
      copyTitle: "Copy the task title",
      copied: "Title copied",
      instruct: "Add an instruction",
      instructPlaceholder: "What to tell the employee next",
      instructSend: "Send",
      instructCancel: "Cancel",
      stop: "Stop",
      stopConfirm: "Stop this task?",
      stopConfirmBody: "The employee's run ends here. The task stays in the list as it stopped.",
      stopYes: "Stop it",
      stopNo: "Keep it running",
      notMine: "Only tasks this plugin created can be driven from here.",
      highlight: "Highlight",
      highlightOff: "Remove the highlight",
      note: "Note",
      notePlaceholder: "A note only you see",
      noteSave: "Save",
      noteClear: "Clear",
      openSession: "Open the conversation",
      openSessionFailed: "The app could not open that conversation. It may not exist any more.",
      openSessionMissing: "That conversation is gone: the app no longer has a conversation for this task.",
      answer: "It is waiting for your answer",
      answerHint: "Send this answer",
      answerFree: "Answer in your own words",
      answerSend: "Send the answer",
      blockedUnknown: "The app reports this task as blocked",
      blocked: {
        stopped: "You stopped it",
        error: "The run ended in an error",
        delivery: "The result could not be delivered",
        interrupted: "The app restarted while this task was running",
        blocked: "The employee reported being stuck",
      },
      archive: "Archive",
      archiveAll: "Archive everything archivable",
      archived: "Filed away",
      archiveFailed: (n) => (n === 1 ? "1 task could not be filed away" : `${n} tasks could not be filed away`),
      archiveNothing: "Nothing in this column may be filed away",
      expand: "Show the whole summary",
      collapse: "Show less",
      result: "What the employee delivered",
      accept: "Accept and archive",
    },

    orb: {
      running: "running",
      waiting: "waiting on you",
      hint: "Open Super Agent",
      hintIdle: "Nothing is running. Click to open Super Agent",
    },

    codes: {
      PERMISSION_DENIED: "The app refused this: this plugin is not allowed to do it.",
      NOT_FOUND: "The app does not know that employee or task any more. Reopen the page and try again.",
      INVALID_ARGUMENT: "Something in the form is not something the app accepts. Check the fields and try again.",
      LIMIT_EXCEEDED: "This plugin already holds as many open tasks as the app allows (10). Finish or archive one first.",
      RATE_LIMITED: "This plugin has created as many tasks as the app allows in one hour (20). Try again later.",
      TIMEOUT: "The app did not answer in time. Try again.",
      UNSUPPORTED: "This version of the app does not support that.",
      CONFIRMATION_REQUIRED: "The app wants a confirmation for that, and this page cannot ask for it.",
      INTERNAL: "The app failed while doing that. The details are in its own log.",
      NOT_MINE: "That task was not created by this plugin, so it cannot be driven from here.",
      BUSY: "A task card is already being drafted. Wait for it to finish, then try again.",
      NO_EMPLOYEE: "No employee has been hired yet, so there is nobody to dispatch to. Hire one in the app first.",
      MODEL_UNAVAILABLE: "The model for one-sentence dispatch is not ready. Pick one in Settings → Plugins → Super Agent, or check that its provider is connected.",
      DRAFT_UNPARSEABLE: "The model did not give a usable task card. Try rephrasing the sentence, or fill the form yourself.",
      PROVIDER_RATE_LIMITED: "The model provider is rate-limiting this account. Wait a moment and try again.",
      PROVIDER_UNAUTHORIZED: "The model provider rejected the app's credentials. Check the provider in Settings → Models.",
      CONTEXT_TOO_LARGE: "The sentence and the roster were too large for the model. Shorten the sentence.",
      NETWORK_ERROR: "The model could not be reached over the network. Check the connection and try again.",
      PLUGIN_NOT_LOADED: "The plugin is not loaded. Enable it in Settings → Plugins.",
      FAILED: "That did not work.",
      UNKNOWN: "That did not work.",
    },

    connection: {
      stale: "Showing the last read from the app.",
      failed: (code) => `Could not read the task list: ${code}`,
      retry: "Try again",
    },
  },

  "zh-CN": {
    title: "Super Agent",
    homeTitle: "Super Agent",
    boardTitle: "任务看板",
    orbTitle: "Super Agent",

    counts: {
      running: "在跑",
      waiting: "等你",
      queued: "排队",
      doneToday: "今日完成",
      doneTodayNote: "以应用记录的当前阶段时间为准",
    },

    stages: {
      queued: "排队中",
      working: "干活中",
      waiting: "等另一个任务",
      "person/answer": "等你回答",
      "person/accept": "等你验收",
      blocked: "卡住了",
      failed: "失败了",
      archived: "已结束",
      unknown: "状态未知",
    },

    columns: {
      queued: "排队",
      active: "进行中",
      waiting: "等你",
      done: "已结束",
      collapse: "收起",
      expand: "展开",
      waitingMark: "等待其他任务",
    },

    time: {
      justNow: "刚刚",
      minutes: (n) => `${n} 分钟前`,
      hours: (n) => `${n} 小时前`,
      days: (n) => `${n} 天前`,
      stage: {
        justNow: "刚进入此阶段",
        minutes: (n) => `在此阶段 ${n} 分钟`,
        hours: (n) => `在此阶段 ${n} 小时`,
        days: (n) => `在此阶段 ${n} 天`,
      },
    },

    form: {
      heading: "派个任务给员工",
      quick: {
        label: "或者一句话派活",
        placeholder: "例如：让 Grace 把 0.9 的更新日志补上，只读，不要动代码",
        generate: "生成任务卡",
        generating: "正在起草…",
        hint: "你在设置里选的模型会把这句话变成下面的表单，最后仍然由你点「开始任务」。",
        suggested: (reason) => `模型建议：${reason}`,
        suggestedLow: (reason) => `模型没把握，请核对：${reason}`,
        noEmployee: "这句话没对上任何员工，请自己选一位。",
        filled: "已按你的一句话填好，发出去之前随便改。",
      },
      employee: "员工",
      employeePick: "选一位员工",
      employeeEmpty: "还没有请员工。先在应用里请一位。",
      employeeBusy: "忙着",
      employeeIdle: "空闲",
      employeeOpen: (n) => `${n} 个未结束任务`,
      employeeWaiting: (n) => `${n} 个在等你`,
      title: "标题",
      titlePlaceholder: "要做什么",
      prompt: "任务说明",
      promptPlaceholder: "细节、约束、从哪看起——发出去就开始干",
      project: "项目",
      projectHint: "可选。员工会在你选的项目里干活。",
      projectNone: "不指定项目",
      permission: "权限上限",
      permissionReadOnly: "只读",
      permissionAcceptEdits: "可改文件",
      permissionHint: "永远不会超过员工自己的模式，有风险的步骤照样逐个问你。",
      submit: "开始任务",
      submitting: "正在下发…",
      draftSaved: "草稿已保存",
    },

    list: {
      heading: "任务",
      all: "全部状态",
      search: "搜索标题",
      searchClear: "清除搜索",
      onlyMine: "只看本插件创建的",
      allEmployees: "全部员工",
      empty: "还没有任务。在上面派第一个。",
      noMatch: "没有符合这些筛选条件的任务。",
      groupEmpty: "没有任务",
      mine: "本插件创建",
      unassigned: "未知员工",
      groupCount: (n) => `${n} 个任务`,
    },

    roster: {
      heading: "员工名册",
      empty: "还没有请员工。",
      busy: "忙着",
      free: "空闲",
      open: (n) => `${n} 个未结束`,
      waiting: (n) => `${n} 个在等你`,
      duty: "职责",
    },

    card: {
      copyTitle: "复制任务标题",
      copied: "已复制标题",
      instruct: "追加指令",
      instructPlaceholder: "接下来要告诉员工什么",
      instructSend: "发送",
      instructCancel: "取消",
      stop: "停止",
      stopConfirm: "停止这个任务？",
      stopConfirmBody: "员工的这一轮会停在这里，任务仍留在列表里，显示为已停。",
      stopYes: "停止",
      stopNo: "继续跑",
      notMine: "只有本插件创建的任务才能在这里驾驭。",
      highlight: "标为重点",
      highlightOff: "取消重点",
      note: "备注",
      notePlaceholder: "只有你看得到的备注",
      noteSave: "保存",
      noteClear: "清除",
      openSession: "打开会话",
      openSessionFailed: "应用没能打开那个会话，它可能已经不在了。",
      openSessionMissing: "会话已经不在了：应用里没有这个任务的会话。",
      answer: "它在等你回答",
      answerHint: "就这么回答",
      answerFree: "自己写一个回答",
      answerSend: "发送回答",
      blockedUnknown: "应用说这个任务卡住了",
      blocked: {
        stopped: "你把它停了",
        error: "这一轮跑出错了",
        delivery: "结果没能投递出去",
        interrupted: "应用重启时它正在跑",
        blocked: "员工自己报告卡住了",
      },
      archive: "归档",
      archiveAll: "把能归档的全部归档",
      archived: "已归档",
      archiveFailed: (n) => `${n} 个任务没能归档`,
      archiveNothing: "这一列里没有可以归档的任务",
      expand: "展开整段摘要",
      collapse: "收起",
      result: "员工的交付摘要",
      accept: "验收并归档",
    },

    orb: {
      running: "在跑",
      waiting: "等你",
      hint: "打开 Super Agent",
      hintIdle: "现在没有任务在跑，点它打开 Super Agent",
    },

    codes: {
      PERMISSION_DENIED: "应用拒绝了：本插件没有这个权限。",
      NOT_FOUND: "应用里已经没有这位员工或这个任务了。重新打开页面再试。",
      INVALID_ARGUMENT: "表单里有应用不接受的内容。检查后重试。",
      LIMIT_EXCEEDED: "本插件未结束的任务已经到应用的上限（10 个）。先完成或归档一个。",
      RATE_LIMITED: "本插件一小时内创建的任务已经到应用的上限（20 个）。过一会儿再试。",
      TIMEOUT: "应用没有及时回应，请重试。",
      UNSUPPORTED: "当前版本的应用不支持这个操作。",
      CONFIRMATION_REQUIRED: "应用要求先确认，而这个页面没法替你确认。",
      INTERNAL: "应用在处理时出错了，细节在它自己的日志里。",
      PLUGIN_NOT_LOADED: "插件没有加载。到 设置 → 插件 里启用它。",
      NOT_MINE: "这个任务不是本插件创建的，不能在这里驾驭。",
      BUSY: "已经有一张任务卡在起草了，等它出来再试。",
      NO_EMPLOYEE: "还没有请员工，没人在等这个任务。先在应用里请一位。",
      MODEL_UNAVAILABLE: "一句话派活用的模型还没就绪。到 设置 → 插件 → Super Agent 里选一个模型，或者先确认它的服务商已经连上。",
      DRAFT_UNPARSEABLE: "模型没给出能用的任务卡。换个说法再说一遍，或者直接自己填表。",
      PROVIDER_RATE_LIMITED: "模型服务商正在限流这个账号，过一会儿再试。",
      PROVIDER_UNAUTHORIZED: "模型服务商拒绝了应用的凭据。到 设置 → 模型 里检查一下。",
      CONTEXT_TOO_LARGE: "这句话和名册对模型来说太长了，把句子写短一点。",
      NETWORK_ERROR: "连不上模型，检查网络后再试。",
      FAILED: "没做成，具体原因在插件的日志里。",
      UNKNOWN: "没做成，应用没有说明原因。",
    },

    connection: {
      stale: "显示的是上一次从应用读到的结果。",
      failed: (code) => `读取任务列表失败：${code}`,
      retry: "重试",
    },
  },
};

/** The table for one locale, falling back to English for anything unusual. */
export function strings(locale) {
  return String(locale ?? "").startsWith("zh") ? TEXT["zh-CN"] : TEXT.en;
}

/**
 * The sentence for one error code.
 *
 * A code this table does not know is printed as itself instead of being folded
 * into a generic sentence: a wrong sentence hides a bug, a code names it.
 */
export function codeText(locale, code) {
  const table = strings(locale).codes;
  return table[code] ?? table.UNKNOWN;
}

export { TEXT };
