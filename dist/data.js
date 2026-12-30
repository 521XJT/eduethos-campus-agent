/* 完全合成的离线演示内容：不是 AI 模型，只匹配下列预置问题；为 EduEthos 合成示例，与真实学校、师生无关。 */
window.COURSE_DATA = {
  synthetic: true,
  notice: '这是完全虚构的《开源软件协作实践》合成演示课程，不来自任何真实高校或教学材料。',
  chapters: [
    { id: 'basics', number: '01', title: '协作基础', questions: ['为什么提交要小步且写清说明？', 'Issue 应包含哪些信息？', '缺少细节时怎样改进 Issue？'] },
    { id: 'review', number: '02', title: '代码评审', questions: ['代码评审应关注什么？', '评审意见如何区分重要程度？', '代码评审是对人的评价吗？'] },
    { id: 'release', number: '03', title: '公开发布', questions: ['开源许可证需要保留哪些信息？', 'MIT 和 Apache-2.0 有什么区别？', '自动化测试有什么作用？'] },
  ],
  docs: [
    { id:'demo-doc-01', title:'合成课程说明：开源软件协作实践', chapterId:'basics', section:'课程说明', enabled:true, custom:false, text:'《开源软件协作实践》是为 EduEthos 演示版编写的完全虚构课程，不来自任何真实高校、教师或教学项目。课程围绕版本控制、任务拆解、代码评审、许可证、测试与文档六个主题展开。三项学习目标是理解协作流程与许可证、提交可复核的变更并参与评审、编写基本测试与文档。所有资料与成绩均为合成演示数据。' },
    { id:'demo-doc-02', title:'版本控制：小步提交与可追溯记录', chapterId:'basics', section:'第1章 协作基础', enabled:true, custom:false, text:'版本控制工具用提交记录保存项目在某一时刻的快照。一次好的提交应聚焦一个可说明的意图，把必要的代码、测试与文档放在一起，并在提交说明中写清改了什么和为什么。提交前先查看变更差异，确认没有误带凭据、本机配置或大体积临时文件。公共分支是多人共享的协作界面，改写历史前应确认影响范围并与协作者沟通。' },
    { id:'demo-doc-03', title:'Issue 与任务拆解', chapterId:'basics', section:'第1章 协作基础', enabled:true, custom:false, text:'Issue 是公开、可追踪的任务记录。一个容易处理的 Issue 通常包含背景、复现步骤或目标、可接受的完成标准，以及必要的范围和依赖说明。缺少细节时，先用提问补充信息，再决定是否拆分为更小的任务。提交代码或文档前引用对应 Issue，可以让评审者快速理解动机。说明问题时应区分事实、假设与猜测，给出最小可复现示例，不要粘贴真实用户数据或访问凭据。' },
    { id:'demo-doc-04', title:'代码评审：关注可理解性与可验证性', chapterId:'review', section:'第2章 协作流程', enabled:true, custom:false, text:'代码评审不是挑错比赛，而是在合并前共同检查变更是否解决问题、是否引入回归、边界情况是否处理、命名与结构是否便于维护。好的评审意见应具体指出位置、影响和改进方向，并对重要程度加以区分：必须修正的问题、可以讨论的建议、个人偏好。作者应把变更保持小而可读，主动说明设计取舍、测试证据和已知限制。对事不对人，遇到分歧时回到需求、规范和测试结果。' },
    { id:'demo-doc-05', title:'开源许可证与署名', chapterId:'release', section:'第3章 公开发布', enabled:true, custom:false, text:'开源许可证说明别人可以如何使用、修改和分发作品。MIT 许可证宽松、文本简短，通常要求保留版权声明和许可声明；Apache-2.0 同样允许商业使用，并额外明确专利授权、要求附带许可证文本和保留声明，还规定修改文件需作标注。许可证不能把他人专有代码或未获允许的个人数据变成可公开内容。发布前应确认有权发布全部文件，核对第三方依赖的许可证并整理声明。本段仅为合成课程的概念说明，不构成法律意见。' },
    { id:'demo-doc-06', title:'测试、文档与持续集成', chapterId:'release', section:'第3章 公开发布', enabled:true, custom:false, text:'测试用于提供可重复的证据：改动在约定条件下符合预期，旧行为没有被意外破坏。自动化测试可分为针对单一函数或模块的单元测试，以及让多个模块共同工作的集成测试；测试应覆盖正常路径、边界条件与可预期的失败。README 文档应说明项目用途、运行和测试方法、依赖与未验证的限制，演示数据要明确标注合成来源。持续集成在每次提交或合并请求上自动运行测试与静态检查，尽早暴露环境差异和回归。本课程只讨论一般方法，不代表演示仓库已验证这些流程。' },
  ],
};

// 以下为合成演示的预置匹配回答，不是真实模型输出，也不能替代阅读完整许可证。
const COURSE_ANSWERS = [
  { topic:'version-control', terms:/版本控制|提交|git|分支/i, intent:/小步|为什么|怎么|注意|检查|写清|作用|追溯|什么是|记录/,
    sources:['demo-doc-02'],
    p:'版本控制把每次提交保存为可追溯的快照。建议一次提交聚焦一个可说明的意图，在说明中写清改了什么和为什么，并查看差异，避免误带凭据、本机配置或临时文件。公共分支上改写历史前，应先确认影响范围并与协作者沟通。',
    bullets:['一次提交聚焦一个可说明的意图。','提交说明写清改了什么和为什么。'] },
  { topic:'issue', terms:/issue|任务|议题|问题记录/i, intent:/拆解|包含|哪些|缺少|改进|应|怎么|怎样|什么|为什么/,
    sources:['demo-doc-03'],
    p:'一个易处理的 Issue 通常写清背景、复现步骤或目标、可接受的完成标准，以及范围和依赖。信息不足时先提问补充，再拆成更小的任务；描述里区分事实、假设和猜测，并给出最小可复现示例。',
    bullets:['背景与问题：发生了什么。','完成标准：怎样才算解决。','范围与依赖：哪些要做、哪些不做。'] },
  { topic:'review', terms:/代码评审|代码审查|评审|code review/i, intent:/关注|重要|区分|怎么|如何|为什么|什么|评价|意见|对事/,
    sources:['demo-doc-04'],
    p:'代码评审是在合并前共同检查变更是否解决问题、是否引入回归、边界是否处理，以及结构是否易维护。意见可以区分必须修正的问题、可讨论的建议和个人偏好；应具体指出位置、影响与改进方向，对事不对人。',
    bullets:['必须修正：正确性、回归或明确规范问题。','建议讨论：可维护性与设计取舍。','个人偏好：不应冒充硬性要求。'] },
  { topic:'license', terms:/许可证|许可协议|license|mit|apache/i, intent:/保留|哪些|什么|区别|什么区别|宽松|为什么|要求|如何使用|商用|注意/,
    sources:['demo-doc-05'],
    p:'MIT 与 Apache-2.0 都是宽松的开源许可证，但侧重点不同。MIT 文本简短，通常要求保留版权与许可声明；Apache-2.0 还明确专利授权，要求附带许可证文本、保留声明，并对修改文件作标注。具体使用应核对完整许可证文本与项目来源，不要只记住口号。',
    bullets:['MIT：简短宽松，保留版权和许可声明。','Apache-2.0：专利条款、NOTICE 与修改标注更明确。'] },
  { topic:'testing', terms:/测试|单元测试|集成测试|自动化测试/, intent:/什么|为什么|怎么|作用|区分|证据|区别|覆盖/,
    sources:['demo-doc-06'],
    p:'自动化测试提供可重复的验证证据。单元测试针对单一函数或模块，集成测试检查多个模块一起工作的行为；好的测试既覆盖正常路径，也覆盖边界和预期失败。测试并不能证明没有缺陷，但能在改动后较早发现回归。',
    bullets:['单元测试：范围小、定位直接。','集成测试：验证模块协作。','测试是证据，不是绝对正确的保证。'] },
  { topic:'documentation', terms:/readme|文档|使用说明/i, intent:/应该写|写什么|包含|说明|作用|为什么|什么/,
    sources:['demo-doc-06'],
    p:'README 应让新读者理解项目用途，并能按步骤运行和测试。至少说明依赖、启动与测试命令、演示数据来源和已知限制；未经验证的流程应如实标注，不要把计划中的检查描述为已经通过。',
    bullets:['用途与范围。','运行、测试与依赖。','演示数据声明与未验证限制。'] },
  { topic:'ci', terms:/持续集成|自动检查|\bci\b/i, intent:/什么|为什么|作用|怎么|检查|流程/,
    sources:['demo-doc-06'],
    p:'持续集成会在提交或合并请求上自动运行检查。常见做法是先让测试和静态检查稳定可靠，再考虑增加发布步骤；演示仓库没有实际配置云端流水线，因此课程只说明一般方法。',
    bullets:['提交后自动运行测试与静态检查。','尽早发现回归与环境差异。'] },
];

function answerQuestion(question, options) {
  options = options || {};
  const q = String(question || '').toLowerCase().replace(/[？?，,。！!；;：:、\s]+/g, '');
  const docs = Array.isArray(options.docs) ? options.docs : window.COURSE_DATA.docs;
  const enabled = new Map(docs.filter(d => d && d.enabled !== false).map(d => [d.id, d]));
  const outOfScope = /售价|多少钱|哪里买|购买|购物|帮我写|代写|论文|作业答案|天气|密钥|密码|api.?key|token/.test(q);
  let hit = COURSE_ANSWERS.find(item => item.terms.test(q) && item.intent.test(q));
  // 仅在追问明确指向上一主题时沿用上一主题。
  if (!hit && /那(许可证|评审|测试|许可协议)(呢|有什么要求)?/.test(q) && /^(license|review|testing)$/.test(options.lastTopic || '')) {
    hit = COURSE_ANSWERS.find(x => x.topic === options.lastTopic);
  }
  const unavailable = (topic) => ({ paragraphs:['当前演示未覆盖这个问题。可以先打开相关课程资料核对；此演示只匹配少量预置合成讲义问答，未连接 AI。'], bullets:[], sourceIds:[], value:'', followups:[], supported:false, label:'当前演示未覆盖', topic:topic || '' });
  if (outOfScope || !hit) return unavailable('');
  const selected = hit.sources.filter(id => enabled.has(id));
  if (selected.length !== hit.sources.length) return {...unavailable(hit.topic), label:'相关资料不可用', paragraphs:['这个问题需要的合成讲义当前不可用，暂时不能给出有依据的回答。请刷新后重试；历史回答仍保留生成时的引用快照。']};
  const suggestions = {
    'version-control':['Issue 应包含哪些信息？','代码评审应关注什么？'],
    issue:['为什么提交要小步且写清说明？','代码评审应关注什么？'],
    review:['代码评审是对人的评价吗？','为什么提交要小步且写清说明？'],
    license:['MIT 和 Apache-2.0 有什么区别？','自动化测试有什么作用？'],
    testing:['持续集成有什么作用？','MIT 和 Apache-2.0 有什么区别？'],
    documentation:['自动化测试有什么作用？','持续集成有什么作用？'],
    ci:['自动化测试有什么作用？','开源许可证需要保留哪些信息？'],
  };
  const followups = suggestions[hit.topic] || [];
  // 预置的学习提醒仅用于演示价值方向展示，属于合成文本。
  const reminders = {
    'version-control':['署名与责任意识','写清改动与依据，能让协作者核对你的工作。记录应真实反映提交内容，不夸大贡献。'],
    issue:['诚实沟通与隐私保护','描述问题时区分事实和猜测，并避免公开真实用户数据或访问凭据。'],
    review:['对事不对人与开放协作','评审意见针对可验证的问题和改进办法，尊重不同经验背景的协作者。'],
    license:['尊重知识产权','公开代码前确认来源与许可证义务。本演示的概述不能替代正式许可证文本。'],
    testing:['实事求是与证据意识','如实报告测试范围和失败情况，不用“通过”掩盖未验证的限制。'],
    documentation:['清晰沟通与责任','把限制写清楚，是对后续使用者和维护者的尊重。'],
    ci:['持续改进与严谨','先保证检查稳定可靠，再逐步扩展自动化，避免把形式上的绿灯等同于质量。'],
  };
  const reminder = reminders[hit.topic];
  const value = reminder?.[1] || '';
  return { paragraphs:[hit.p], bullets:hit.bullets.slice(), sourceIds:selected, value, valueTitle:value ? '课程思政 · '+reminder[0] : '', valueRevision:2, followups, supported:true, label:'预置合成讲义回答', topic:hit.topic };
}
window.answerQuestion = answerQuestion;
