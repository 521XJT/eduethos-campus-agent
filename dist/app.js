'use strict';
// Demo history is browser-local. Self-hosted account history is server-owned.
window.eduApp = function () {
  const KEY = 'eduethos.course-demo.v1';
  const LEGACY_COURSE_ID = 'course-open-source-practice';
  const copy = value => JSON.parse(JSON.stringify(value));
  const uid = () => window.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
  const requestWithTimeout = (url, options, timeoutMs=12000) => {
    const controller=new AbortController();let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('请求超时，请稍后重试。'));},timeoutMs);});
    return Promise.race([fetch(url,{...options,signal:controller.signal}),timeout]).finally(()=>clearTimeout(timer));
  };
  let toastTimer, returnFocus;
  let identityEpoch=0;
  let isolatedWriteChain=Promise.resolve();
  return {
    role: 'student', chapterId: 'basics', view: 'chat', chapters: copy(window.COURSE_DATA.chapters),
    docs: copy(window.COURSE_DATA.docs), messages: [], sessions: [], activeSessionId: '', activeMessageId: '',
    draft: '', busy: false, error: '', toast: '', storageWarning: '', sidebarOpen: false,
    sourceOpen: false, activeSource: null, entryOpen: true, displayName: '同学', entryName: '', entryRole: 'student',
    demoLoginEnabled: false, demoAccounts: [], demoPassword: '', guestMode: false, demoUser: null, loginUsername: '', loginPassword: '', loginBusy: false, loginError: '',
    initialized: false, identityReady: false, accountMode: 'demo', accountId: '', stateRevision: 0,
    identityEpoch: 0, identityLoadPromise: null, reportExporting: false, serviceStatus: '正在检查问答服务…',
    serviceModel: '', serviceProvider: '', knowledgeCount: 0, signInRequired: false,
    modelConfig: null, modelForm: {provider:'deepseek',protocol:'openai',model:'',baseUrl:'',apiKey:''},
    modelLoading: false, modelSaving: false, modelTesting: false, modelNotice: '', modelTest: null, modelShowKey: false,
    analyticsSource: 'actual', analyticsRange: 'all', analyticsFilter: 'all', sampleAnalyticsSessions: [],
    courses: [], courseId: '', courseLoading: false, courseDetail: null,
    students: [], assessments: [], scoreSaving: false, scoreNotice: '',
    scoreImportOpen: false, scoreImportText: '', scoreImporting: false, scoreImportNotice: '',
    design: null, draftInput: {title:'',subject:'',description:'',syllabus:'',visibility:'class',classId:''},
    draftLoading: false, courseSaving: false, studioNotice: '',
    agentMessages: [], agentDraft: '', agentBusy: false, agentError: '', agentNotice: '', agentProposal: null,
    agentRosterName: '', agentRosterFile: '', agentRosterText: '', agentRosterClass: '', agentRosterPassword: '',
    agentRosterPreview: null, agentRosterBusy: false, agentRosterNotice: '',
    briefing: null, briefingLoading: false, briefingError: '',
    assignments: [], assignmentsLoading: false, assignmentsError: '', assignmentNotice: '',
    assignmentDetail: null, assignmentDetailLoading: false, assignmentFormOpen: false, assignmentSaving: false,
    assignmentForm: {title:'',description:'',rubric:'',dueAt:'',maxScore:100,assessmentId:''},
    assignmentSubmitText: '', assignmentSubmitting: false, assignmentReview: {}, assignmentGradingId: '', assignmentReminding: false,
    notifications: [], unreadCount: 0, notificationsOpen: false, notificationsLoading: false,
    agentHabits: [], agentHabitsLoaded: false,
    teacherSessions: [], teacherClasses: [], teacherDataLoaded: false,
    adminUsers: [], adminClasses: [], adminMemberships: [], adminLoading: false,
    newAccount: {username:'',displayName:'',password:'',role:'student'}, newClassName:'', assignClassId:'', assignUserId:'',
    get courseSessions() {
      if(!this.courseId) return this.sessions;
      const legacy=this.courseId===LEGACY_COURSE_ID;
      return this.sessions.filter(s=>s.courseId===this.courseId || (legacy && !s.courseId));
    },
    get suggestionQuestions() {
      const detail=this.courseDetail&&this.courseDetail.course&&this.courseDetail.course.id===this.courseId?this.courseDetail:null;
      const titles=[...new Set((detail?.documents||[]).map(d=>d.title).filter(Boolean))].slice(0,3);
      const title=this.activeCourse?.title||'本课程';
      const questions=titles.map(item=>`请梳理「${item}」的核心知识点。`);
      const objective=detail?.objectives?.[0];
      if(questions.length<3&&objective)questions.push(`课程目标「${objective.code}」要求掌握什么？`);
      if(!questions.length)questions.push(`${title}主要讲什么？`);
      questions.push(`${title}的重点内容有哪些？`);
      return [...new Set(questions)].slice(0,3);
    },
    get agentExamples() {
      const title=this.activeCourse?.title||'本课程';
      const assessment=this.assessments?.[0]?.name||'平时作业';
      const student=this.students?.[0]?.displayName||'合成学生甲';
      const defaults=[
        '今天'+title+'的作业提交情况怎么样？',
        '还有谁没交'+assessment+'？',
        student+'的'+assessment+'多少分？',
        '帮我生成第三章教案，结合最近的人工智能热点'
      ];
      const createCourse='帮我建一门软件测试技术课程';
      const habits=(this.agentHabits||[]).slice(0,2).map(item=>item.phrase).filter(Boolean);
      return [...new Set([...habits,createCourse,...defaults])].slice(0,4);
    },
    get analytics() {
      const base=this.accountMode==='isolated'&&this.role==='teacher' ? this.teacherSessions : this.analyticsSource==='sample'?this.sampleAnalyticsSessions:this.sessions;
      const sessions=this.courseId
        ? base.map(s=>({...s,messages:(s.messages||[]).filter(m=>m.courseId===this.courseId || (this.courseId===LEGACY_COURSE_ID && !m.courseId))})).filter(s=>s.messages.length)
        : base;
      const categories=this.activeCourse?.profile?.analyticsCategories
        || (this.courseId&&this.courseId!==LEGACY_COURSE_ID?window.CourseAnalytics.generalCategories:undefined);
      return window.CourseAnalytics.build(sessions,{range:this.analyticsRange,now:new Date(),categories});
    },
    get activeCourse() { return this.courses.find(c=>c.id===this.courseId)||null; },
    get canManageAssignments() { return this.role==='admin'||this.courseDetail?.canEdit===true; },
    get assignmentReviewCount() { return (this.assignments||[]).reduce((sum,item)=>sum+(Number(item.stats?.reviewCount)||0),0); },
    get assignmentMissingCount() { return (this.assignments||[]).reduce((sum,item)=>sum+(Number(item.stats?.missingCount)||0),0); },
    get assignmentPendingCount() { return (this.assignments||[]).reduce((sum,item)=>sum+(Number(item.stats?.pendingCount)||0),0); },
    get assignmentTodoCount() { return (this.assignments||[]).filter(item=>item.status==='published' && !item.mySubmission && this.assignmentDueTime(item.dueAt)>Date.now()).length; },
    get selectedModelPreset() { return (this.modelConfig?.presets||[]).find(p=>p.id===this.modelForm.provider)||null; },
    get modelKeyPlaceholder() {
      if(this.modelConfig?.hasKey)return `已保存 ${this.modelConfig.keyMasked||'密钥'}，留空则保留`;
      return this.selectedModelPreset?.keyRequired===false?'本地服务可留空':'粘贴 API Key';
    },
    get modelStatusText() {
      if(!this.modelConfig)return '读取配置中';
      if(this.modelConfig.error)return '配置异常';
      return this.modelConfig.configured?'已连接':'未配置密钥';
    },
    get achievement() {
      const detail=this.courseDetail&&this.courseDetail.course&&this.courseDetail.course.id===this.courseId?this.courseDetail:null;
      return window.CourseAchievement.build({
        objectives:detail?.objectives||[], assessments:detail?.assessments||[], matrix:detail?.matrix||[],
        students:detail?.students||[], scores:detail?.scores||[]
      });
    },
    get filteredAnalyticsQuestions() {
      return this.analytics.questions.filter(q=>this.analyticsFilter==='all'||q.categoryId===this.analyticsFilter).slice(0,8);
    },
    get currentChapter() { return this.chapters.find(c => c.id === this.chapterId) || this.chapters[0]; },
    get currentMessage() { return this.messages.find(m => m.id === this.activeMessageId) || this.messages.at(-1) || null; },
    get relevantSources() { return this.currentMessage?.sources || []; },
    sourceLabel(source) {
      if (!source) return '查看资料';
      const location = source.section || '';
      return source.title + (location ? ' · ' + (location.length > 28 ? location.slice(0,28)+'…' : location) : '');
    },
    init() {
      if (this.initialized) return;
      this.initialized = true;
      this.sampleAnalyticsSessions=window.CourseAnalytics.sampleSessions(new Date());
      // The self-hosted entry point injects this flag before app.js runs. Never
      // read browser-local history on that path, even before health has loaded.
      this.accountMode=window.EDUETHOS_ACCOUNT_MODE==='isolated'?'isolated':'demo';
      if(this.accountMode==='isolated'){
        this.identityReady=false;this.resetPrivateState();this.demoUser=null;this.accountId='';this.entryOpen=true;
      }else this.restoreLocalState();
      if(this.accountMode==='isolated'){
        window.addEventListener?.('focus',()=>this.refreshServiceStatus());
        document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)this.refreshServiceStatus();});
      }
      this.refreshServiceStatus();
      document.addEventListener('keydown', e => {
        if (e.key !== 'Tab' || !(this.entryOpen || this.sourceOpen)) return;
        const dialog = document.querySelector(this.sourceOpen ? '.source-dialog' : '.entry-dialog');
        const nodes = [...(dialog?.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]') || [])].filter(n=>!n.disabled && n.getClientRects().length);
        if (!nodes.length) return;
        if (e.shiftKey && (document.activeElement===nodes[0] || !dialog.contains(document.activeElement))) {e.preventDefault();nodes.at(-1).focus();}
        else if (!e.shiftKey && (document.activeElement===nodes.at(-1) || !dialog.contains(document.activeElement))) {e.preventDefault();nodes[0].focus();}
      });
    },
    restoreLocalState() {
      try {
        const raw=localStorage.getItem(KEY);
        if(raw){
          const saved=JSON.parse(raw);
          if(saved.version!==1||!Array.isArray(saved.sessions)||!Array.isArray(saved.docs))throw new Error('invalid state');
          const isDoc=d=>d&&typeof d.id==='string'&&typeof d.title==='string'&&typeof d.text==='string'&&this.chapters.some(c=>c.id===d.chapterId);
          this.docs=saved.docs.filter(isDoc).slice(0,40).map(d=>({...d,enabled:d.enabled!==false}));
          for(const d of window.COURSE_DATA.docs){const index=this.docs.findIndex(x=>x.id===d.id);if(index<0)this.docs.push(copy(d));else this.docs[index]=copy(d);}
          this.sessions=saved.sessions.filter(s=>s&&typeof s.id==='string'&&typeof s.title==='string'&&this.chapters.some(c=>c.id===s.chapterId)&&Array.isArray(s.messages)).slice(0,20);
          for(const s of this.sessions)s.messages=s.messages.filter(m=>m&&typeof m.id==='string'&&typeof m.question==='string'&&m.answer&&Array.isArray(m.answer.paragraphs)&&Array.isArray(m.answer.bullets)&&Array.isArray(m.answer.sourceIds)&&Array.isArray(m.answer.followups)&&Array.isArray(m.sources)).slice(-40);
          this.displayName=String(saved.displayName||'同学').slice(0,20);this.role=saved.role==='teacher'?'teacher':'student';this.entryOpen=saved.entered!==true;
          const session=this.sessions.find(s=>s.id===saved.activeSessionId)||this.sessions[0];if(session)this.restoreSession(session);
        }
      } catch(_){this.storageWarning='未能读取本地记录，当前可继续体验；原记录未被主动删除。';}
      this.entryName=this.displayName==='同学'?'':this.displayName;this.entryRole=this.role;
      this.view=this.role==='teacher'?'analytics':'chat';
      if(!this.activeSessionId){this.activeSessionId=uid();this.chapterId='basics';}
      this.identityReady=true;
    },
    resetPrivateState() {
      this.sessions=[];this.messages=[];this.activeMessageId='';this.activeSessionId=uid();this.chapterId='basics';
      this.docs=copy(window.COURSE_DATA.docs);this.draft='';this.error='';this.storageWarning='';
      this.stateConflict=false;
      this.courses=[];this.courseId='';this.courseDetail=null;this.students=[];this.assessments=[];
      this.scoreNotice='';this.design=null;this.studioNotice='';
      this.agentMessages=[];this.agentDraft='';this.agentBusy=false;this.agentError='';this.agentNotice='';this.agentProposal=null;
      this.assignments=[];this.assignmentsError='';this.assignmentNotice='';this.assignmentDetail=null;this.assignmentFormOpen=false;
      this.assignmentReview={};this.assignmentSubmitText='';this.assignmentSubmitting=false;
      this.notifications=[];this.unreadCount=0;this.notificationsOpen=false;this.assignmentForm={title:'',description:'',rubric:'',dueAt:'',maxScore:100,assessmentId:''};
      this.briefing=null;this.briefingLoading=false;this.briefingError='';this.agentHabits=[];this.agentHabitsLoaded=false;
      this.agentRosterName='';this.agentRosterFile='';this.agentRosterText='';this.agentRosterClass='';this.agentRosterPassword='';this.agentRosterPreview=null;this.agentRosterBusy=false;this.agentRosterNotice='';
      this.draftInput={title:'',subject:'',description:'',syllabus:'',visibility:'class',classId:''};
      this.teacherSessions=[];this.teacherClasses=[];this.teacherDataLoaded=false;
      this.analyticsSource='actual';this.analyticsFilter='all';this.analyticsRange='all';
      this.adminUsers=[];this.adminClasses=[];this.adminMemberships=[];
      this.newAccount={username:'',displayName:'',password:'',role:'student'};
      this.newClassName='';this.assignClassId='';this.assignUserId='';this.adminLoading=false;
      this.sourceOpen=false;this.activeSource=null;this.sidebarOpen=false;
    },
    normalizeServerUser(user) {
      return user&&typeof user.id==='string'&&['admin','student','teacher'].includes(user.role)&&typeof user.username==='string'
        ? {id:user.id,username:user.username,role:user.role,displayName:String(user.displayName||user.username).slice(0,40)} : null;
    },
    clearIsolatedIdentity(message='登录已过期，请重新登录。') {
      identityEpoch++;this.identityEpoch=identityEpoch;this.demoUser=null;this.accountId='';this.stateRevision=0;
      this.identityLoadPromise=null;
      this.resetPrivateState();this.role='student';this.displayName='同学';this.view='chat';this.entryOpen=true;
      this.loginPassword='';this.loginError=message;this.signInRequired=true;this.identityReady=true;
    },
    async isolatedRequest(url, options={}, expectedId=this.accountId) {
      const headers={Accept:'application/json',...(options.headers||{})};
      if(expectedId)headers['X-Expected-User-Id']=expectedId;
      if(options.body&&!headers['Content-Type'])headers['Content-Type']='application/json';
      const epoch=identityEpoch;
      const response=await requestWithTimeout(url,{...options,headers});
      let payload={};try{payload=await response.json();}catch(_){ }
      if(epoch!==identityEpoch)throw Object.assign(new Error('账号已切换，请重新操作。'),{code:'stale_identity'});
      if(response.status===401){this.clearIsolatedIdentity('登录已过期，请重新登录。');throw Object.assign(new Error('登录已过期，请重新登录。'),{code:'identity_expired'});}
      if(response.status===409&&['identity_mismatch','identity_changed'].includes(payload.code)){
        this.clearIsolatedIdentity('此浏览器中的账号已在其他标签页切换，请重新登录。');
        throw Object.assign(new Error('账号已在其他标签页切换，请重新登录。'),{code:'identity_mismatch'});
      }
      return {response,payload,epoch};
    },
    async activateIsolatedUser(user) {
      user=this.normalizeServerUser(user);
      if(!user){this.clearIsolatedIdentity('请使用管理员创建的账号登录。');return false;}
      const changed=this.accountId!==user.id;
      if(changed){identityEpoch++;this.identityEpoch=identityEpoch;this.resetPrivateState();this.accountId=user.id;this.stateRevision=0;}
      this.demoUser=user;this.role=user.role;this.displayName=user.displayName;
      this.entryOpen=false;this.loginPassword='';this.loginError='';this.guestMode=false;this.signInRequired=false;
      this.entryName=user.displayName;
      this.identityReady=false;
      const expected=user.id, epoch=identityEpoch;
      if(changed){
        this.identityLoadPromise=this.loadPrivateState(expected,epoch);
        if(!await this.identityLoadPromise)return false;
      }else if(!this.identityReady&&this.identityLoadPromise){
        if(!await this.identityLoadPromise)return false;
      }
      this.identityReady=true;
      this.view='briefing';
      await this.loadCourses(expected,epoch);
      await this.loadNotifications(expected,epoch);
      if(user.role==='teacher')await this.loadTeacherQuestions(expected,epoch);
      if(user.role==='admin')await this.loadAdminOverview(expected,epoch);
      await this.loadBriefing(expected,epoch);
      if(epoch===identityEpoch){this.identityReady=true;this.scrollToLast();}
      return true;
    },
    async loadPrivateState(expected,epoch) {
      try{
        const {response,payload}=await this.isolatedRequest('/api/me/state',{method:'GET'},expected);
        if(epoch!==identityEpoch)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取账号数据。');
        if(payload.userId!==expected)throw Object.assign(new Error('账号已在其他标签页切换，请重新登录。'),{code:'identity_mismatch'});
        const state=payload.state;
        if(!state||!Array.isArray(state.sessions)||!Array.isArray(state.docs))throw new Error('账号数据格式无效。');
        this.sessions=state.sessions.slice(0,20);this.docs=state.docs.slice(0,40);
        for(const d of window.COURSE_DATA.docs){const index=this.docs.findIndex(x=>x.id===d.id);if(index<0)this.docs.push(copy(d));else this.docs[index]=copy(d);}
        this.stateRevision=Number.isSafeInteger(payload.revision)?payload.revision:0;
        const current=this.sessions.find(s=>s.id===state.activeSessionId)||this.sessions[0];
        if(current)this.restoreSession(current);else{this.activeSessionId=uid();this.messages=[];this.chapterId='basics';}
        return true;
      }catch(error){
        if(epoch===identityEpoch&&['identity_expired','identity_mismatch','identity_changed'].includes(error.code)){
          this.clearIsolatedIdentity('账号状态已变化，请重新登录。');
        }else if(epoch===identityEpoch){
          this.resetPrivateState();this.demoUser=null;this.accountId='';this.entryOpen=true;this.loginError=error.message||'无法读取账号数据，请重试。';this.signInRequired=true;
        }
        return false;
      }
    },
    persist() {
      if(this.accountMode==='isolated'){
        const expected=this.accountId, epoch=identityEpoch;
        if(!expected||!this.demoUser||this.demoUser.id!==expected)return false;
        const state={sessions:copy(this.sessions),docs:copy(this.docs),activeSessionId:this.activeSessionId};
        isolatedWriteChain=isolatedWriteChain.then(async()=>{
          if(epoch!==identityEpoch||this.accountId!==expected||this.stateConflict)return;
          const {response,payload}=await this.isolatedRequest('/api/me/state',{method:'PUT',body:JSON.stringify({userId:expected,revision:this.stateRevision,state})},expected);
          if(epoch!==identityEpoch||this.accountId!==expected)return;
          if(response.status===409){
            if(payload.code==='revision_conflict'){
              this.stateConflict=true;this.storageWarning='账号数据已在其他标签页更新；已保留本次修改，刷新后可读取最新版本。';
              this.notify('账号数据发生并发更新，请稍后刷新核对。');return;
            }
            if(['identity_mismatch','identity_changed'].includes(payload.code)){this.clearIsolatedIdentity('账号已在其他标签页切换，请重新登录。');return;}
          }
          if(!response.ok)throw new Error(payload.error||'账号数据暂未保存。');
          if(payload.userId!==expected){this.clearIsolatedIdentity('账号已在其他标签页切换，请重新登录。');return;}
          this.stateRevision=Number.isSafeInteger(payload.revision)?payload.revision:this.stateRevision+1;
          this.storageWarning='';this.stateConflict=false;
        }).catch(error=>{
          if(epoch===identityEpoch&&this.accountId===expected&&error.code!=='identity_expired'&&error.code!=='identity_mismatch'){
            this.storageWarning='账号数据暂未保存；请检查网络后重试。';
          }
        });
        return true;
      }
      try {
        localStorage.setItem(KEY, JSON.stringify({version:1, sessions:this.sessions, docs:this.docs, displayName:this.displayName, role:this.role, entered:!this.entryOpen, activeSessionId:this.activeSessionId}));
        this.storageWarning = '';
        return true;
      } catch (_) {
        this.storageWarning = '浏览器未能保存记录。当前内容仍可使用，刷新后可能丢失；可先选中并复制需要保留的文字。';
        return false;
      }
    },
    async retrySave() {
      if(this.accountMode!=='isolated'||!this.accountId)return;
      if(this.stateConflict){this.notify('另一个标签页已更新账号数据，请刷新后查看最新版本。');return;}
      this.storageWarning='';this.persist();await isolatedWriteChain;
      if(this.storageWarning)this.notify('账号数据仍未保存，请检查网络后重试。');
      else this.notify('账号数据已保存。');
    },
    syncSession() {
      const current = {id:this.activeSessionId, title:this.messages[0]?.question.slice(0,45) || '新对话',chapterId:this.chapterId,courseId:this.courseId,messages:this.messages.slice(-40),updatedAt:new Date().toISOString()};
      this.sessions = [current,...this.sessions.filter(s=>s.id!==current.id)].slice(0,20);
    },
    restoreSession(s) {
      const sessionCourse=typeof s.courseId==='string'?s.courseId:'';
      if(sessionCourse!==this.courseId){
        this.courseId=sessionCourse;this.courseDetail=null;this.students=[];this.assessments=[];this.scoreNotice='';
        if(sessionCourse)this.loadCourseDetail(sessionCourse);
      }
      this.activeSessionId=s.id; this.chapterId=s.chapterId; this.messages=copy(s.messages);
      this.activeMessageId=this.messages.at(-1)?.id || ''; this.draft='';this.error='';this.view='chat';
    },
    enterDemo() {
      if(this.accountMode==='isolated')return;
      if (this.demoUser) { this.loginError='此账号身份已由体验账号确定，请退出后使用另一身份账号登录。'; this.entryOpen=true; return; }
      this.displayName=this.entryName.trim().slice(0,20) || (this.entryRole==='teacher'?'老师':'同学');
      this.role=this.entryRole==='teacher'?'teacher':'student'; this.entryOpen=false;
      this.view=this.role==='teacher'?'analytics':'chat';this.persist();if(this.view==='chat')this.scrollToLast();
      this.$nextTick(()=>document.querySelector(this.role==='teacher'?'.page-heading h1':'#question-draft')?.focus());
    },
    async loginDemo() {
      if (this.loginBusy) return;
      const username=this.loginUsername.trim(), password=this.loginPassword;
      if(!username||!password){this.loginError='请输入体验账号和密码。';return;}
      this.loginBusy=true;this.loginError='';
      try {
        if(this.accountMode==='isolated'){
          // Drop old in-memory data before credentials can change the shared cookie.
          identityEpoch++;this.identityEpoch=identityEpoch;this.accountId='';this.demoUser=null;this.resetPrivateState();
          const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({username,password})});
          const payload=await response.json();
          if(!response.ok||!this.normalizeServerUser(payload?.user))throw new Error(payload?.error||'登录失败，请重试。');
          const user=this.normalizeServerUser(payload.user);this.loginPassword='';
          await this.activateIsolatedUser(user);return;
        }
        const response=await requestWithTimeout('/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({username,password})});
        const payload=await response.json();
        if(!response.ok||!payload?.user||!['student','teacher'].includes(payload.user.role))throw new Error(payload?.error||'登录失败，请重试。');
        this.demoUser=payload.user;this.loginPassword='';this.displayName=payload.user.displayName||payload.user.username;
        this.role=payload.user.role;this.view=this.role==='teacher'?'analytics':'chat';this.entryOpen=false;this.signInRequired=false;
        this.persist();await this.refreshServiceStatus();this.scrollToLast();
      } catch(error){this.loginError=error?.message||'登录失败，请稍后重试。';}
      finally{this.loginBusy=false;}
    },
    async logoutDemo() {
      if(this.loginBusy)return;
      this.loginBusy=true;
      try {
        if(this.accountMode==='isolated'){
          if(this.storageWarning){this.notify('账号数据尚未确认保存；请先刷新核对或复制需要保留的内容。');return;}
          await isolatedWriteChain;
          if(this.storageWarning){this.notify('账号数据尚未确认保存；请先刷新核对或复制需要保留的内容。');return;}
          const expected=this.accountId;
          identityEpoch++;this.identityEpoch=identityEpoch;
          const response=await fetch('/api/auth/logout',{method:'POST',headers:{Accept:'application/json',...(expected?{'X-Expected-User-Id':expected}:{})}});
          if(response.status===401||response.status===409){this.clearIsolatedIdentity('账号状态已变化，请重新登录。');this.loginUsername='';return;}
          if(!response.ok)throw new Error('logout failed');
          this.clearIsolatedIdentity('请输入管理员创建的账号和密码。');this.loginUsername='';this.loginPassword='';return;
        }
        const response=await requestWithTimeout('/api/demo/logout',{method:'POST',headers:{Accept:'application/json'}});
        if(!response.ok)throw new Error('logout failed');
        const payload=await response.json();if(payload?.ok!==true)throw new Error('logout failed');
        this.demoUser=null;this.loginPassword='';this.loginUsername='';this.loginError='';this.guestMode=false;this.entryOpen=true;
        this.notify('已退出体验账号；历史仍保存在此浏览器。');this.refreshServiceStatus();
      }
      catch (_) { this.notify('退出请求未能送达，请刷新页面重试。');return; }
      finally {this.loginBusy=false;}
    },
    showEntry() { if(this.accountMode==='isolated'&&this.demoUser){this.notify('请先退出当前账号，再登录其他账号。');return;}this.entryName=this.displayName;this.entryRole=this.role;this.guestMode=false;this.loginError='';this.entryOpen=true;this.$nextTick(()=>document.getElementById(this.demoUser?'entry-return':this.demoLoginEnabled?'demo-username':'entry-name')?.focus()); },
    fillDemoAccount(account) {
      if(!account||typeof account.username!=='string')return;
      this.loginUsername=account.username;this.loginPassword=this.demoPassword||'';this.loginError='';
      this.$nextTick(()=>document.querySelector('.demo-login-form .entry-submit')?.focus());
    },
    switchRole(role) {
      if(this.accountMode==='isolated')return;
      if (this.busy) return;
      if(this.demoUser&&role!==this.demoUser.role){this.notify('此体验账号身份固定；请退出后使用另一身份账号登录。');return;}
      this.role=role==='teacher'?'teacher':'student'; this.view=this.role==='teacher'?'analytics':'chat';
      this.persist();this.notify(this.role==='teacher'?'已切换到教师体验':'已切换到学生体验');
    },
    selectChapter(id) {
      if (this.busy || !this.chapters.some(c=>c.id===id)) return;
      if (this.chapterId!==id) {this.chapterId=id;this.newChat();}
      this.view='chat';
    },
    newChat() {
      if (this.busy) return;
      this.messages=[]; this.activeMessageId='';this.activeSessionId=uid();this.draft='';this.error='';this.view='chat';this.sidebarOpen=false;
      this.sourceOpen=false;this.activeSource=null;this.scrollToLast();
      this.$nextTick(()=>document.getElementById('question-draft')?.focus());
    },
    openSession(id) {
      if (this.busy) return;
      const s=this.sessions.find(x=>x.id===id);if (!s) return;
      this.restoreSession(s);this.persist();this.scrollToLast();
    },
    async refreshServiceStatus() {
      try {
        const response=await fetch('/api/health',{headers:{Accept:'application/json'}});
        if(!response.ok)throw new Error('health unavailable');
        const data=await response.json();
        if(!data || typeof data.configured!=='boolean' || typeof data.knowledgeCount!=='number')throw new Error('invalid health response');
        if(data.accountMode==='isolated'&&this.accountMode!=='isolated'){
          this.accountMode='isolated';identityEpoch++;this.identityEpoch=identityEpoch;this.resetPrivateState();this.demoUser=null;this.accountId='';this.entryOpen=true;this.identityReady=false;
        }
        if(this.accountMode==='isolated'){
          this.demoLoginEnabled=true;this.serviceModel=typeof data.model==='string'?data.model:'';
          this.serviceProvider=typeof data.provider==='string'?data.provider:'';this.knowledgeCount=data.knowledgeCount;
          this.demoAccounts=Array.isArray(data.demoAccounts)?data.demoAccounts.filter(item=>item&&typeof item.username==='string'&&['admin','teacher','student'].includes(item.role)):[];
          this.demoPassword=typeof data.demoPassword==='string'?data.demoPassword:'';
          this.signInRequired=!data.user;
          const provider=this.serviceProvider||'模型服务';
          this.serviceStatus=data.configured?`文档检索 · ${this.serviceModel||'模型'} · 提问会发送至 ${provider}`:'文档检索可用 · 模型未配置';
          const user=this.normalizeServerUser(data.user);
          if(user){
            if(this.accountId!==user.id||!this.demoUser)await this.activateIsolatedUser(user);
            else if(!this.identityReady&&this.identityLoadPromise){
              const ready=await this.identityLoadPromise;
              if(ready&&this.accountId===user.id){this.identityReady=true;await this.loadCourses(user.id,identityEpoch);await this.loadNotifications(user.id,identityEpoch);if(user.role==='teacher')await this.loadTeacherQuestions(user.id,identityEpoch);if(user.role==='admin')await this.loadAdminOverview(user.id,identityEpoch);await this.loadBriefing(user.id,identityEpoch);}
            }
            else if(this.demoUser?.role!==user.role){this.clearIsolatedIdentity('账号角色已变更，请重新登录。');}
          }else if(this.demoUser||this.accountId){this.clearIsolatedIdentity('登录已过期，请重新登录。');}
          else this.identityReady=true;
          if(this.entryOpen)this.$nextTick(()=>document.getElementById('demo-username')?.focus());
          return;
        }
        if(!this.identityReady)this.restoreLocalState();
        this.demoLoginEnabled=data.demoLoginEnabled===true;
        const serverUser=data.user&&['student','teacher'].includes(data.user.role)?data.user:null;
        const identityChanged=serverUser&&(!this.demoUser||this.demoUser.username!==serverUser.username||this.demoUser.role!==serverUser.role);
        if(serverUser){
          this.demoUser=serverUser;
          if(identityChanged){this.displayName=serverUser.displayName||serverUser.username;this.role=serverUser.role;this.view=this.role==='teacher'?'analytics':'chat';this.entryOpen=false;this.guestMode=false;}
        }
        if(this.demoLoginEnabled&&this.entryOpen&&!this.demoUser)this.entryRole='student';
        this.serviceModel=typeof data.model==='string'?data.model:'';
        this.serviceProvider=typeof data.provider==='string'?data.provider:'';
        this.knowledgeCount=data.knowledgeCount;
        this.signInRequired=data.requiresSignIn===true;
        this.serviceStatus=data.configured
          ? `文档检索 · ${this.serviceModel || '模型'} · 提问会发送至 ${this.serviceProvider || '模型服务'}`
          : '文档检索可用 · 模型未配置';
        if(this.entryOpen)this.$nextTick(()=>document.getElementById(this.demoUser?'entry-return':this.demoLoginEnabled&&!this.guestMode?'demo-username':'entry-name')?.focus());
      } catch (_) {
        if(this.accountMode==='isolated'){this.demoLoginEnabled=true;if(!this.demoUser){this.identityReady=true;this.entryOpen=true;this.loginError='暂时无法连接账号服务，请稍后重试。';}}
        this.serviceStatus='问答服务暂不可用 · 可重试';
      }
    },
    async loadTeacherQuestions(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||this.role!=='teacher'||!expected)return false;
      try{
        const query=this.courseId?'?courseId='+encodeURIComponent(this.courseId):'';
        const {response,payload}=await this.isolatedRequest('/api/teacher/questions'+query,{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取班级统计。');
        if(payload.userId!==expected){this.clearIsolatedIdentity('账号已在其他标签页切换，请重新登录。');return false;}
        if(!Array.isArray(payload.sessions)||!Array.isArray(payload.classes))throw new Error('班级统计格式无效。');
        this.teacherSessions=payload.sessions;this.teacherClasses=payload.classes;this.teacherDataLoaded=true;this.analyticsSource='actual';
        return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.storageWarning=error.message||'班级统计暂时无法加载。';return false;}
    },
    async loadAdminOverview(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!expected)return false;
      this.adminLoading=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/admin/overview',{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取账号管理数据。');
        if(payload.userId!==expected){this.clearIsolatedIdentity('账号已在其他标签页切换，请重新登录。');return false;}
        this.adminUsers=Array.isArray(payload.users)?payload.users:[];this.adminClasses=Array.isArray(payload.classes)?payload.classes:[];
        this.adminMemberships=Array.isArray(payload.memberships)?payload.memberships:[];return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'账号管理数据暂时无法加载。');return false;}
      finally{this.adminLoading=false;}
    },
    async adminRequest(path, body, method='POST') {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!this.accountId)return false;
      const expected=this.accountId,epoch=identityEpoch;
      try{
        const {response,payload}=await this.isolatedRequest(path,{method,body:body===undefined?undefined:JSON.stringify(body)},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'操作未能完成。');
        if(payload.userId&&payload.userId!==expected){this.clearIsolatedIdentity('账号已在其他标签页切换，请重新登录。');return false;}
        await this.loadAdminOverview(expected,epoch);this.notify('已保存。');return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'操作未能完成。');return false;}
    },
    async createAccount() {
      const input=this.newAccount;
      if(!input.username||!input.password||!input.displayName){this.notify('请填写账号、姓名和初始密码。');return;}
      const ok=await this.adminRequest('/api/admin/users',{username:input.username.trim(),password:input.password,displayName:input.displayName.trim(),role:input.role});
      if(ok)this.newAccount={username:'',displayName:'',password:'',role:'student'};
    },
    async createClass() {
      if(!this.newClassName.trim()){this.notify('请输入班级名称。');return;}
      if(await this.adminRequest('/api/admin/classes',{name:this.newClassName.trim()}))this.newClassName='';
    },
    async assignClass() {
      if(!this.assignClassId||!this.assignUserId){this.notify('请选择班级和教师或学生账号。');return;}
      const ok=await this.adminRequest('/api/admin/memberships',{classId:this.assignClassId,userId:this.assignUserId});
      if(ok){this.assignClassId='';this.assignUserId='';}
    },
    async removeClassMembership(classId,userId) {
      return this.adminRequest('/api/admin/memberships',{classId,userId},'DELETE');
    },
    async loadModelConfig(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!expected)return false;
      this.modelLoading=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/admin/model',{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取模型配置。');
        this.modelConfig=payload;
        this.modelForm={provider:payload.provider||'deepseek',protocol:payload.protocol||'openai',
          model:payload.model||'',baseUrl:payload.baseUrl||'',apiKey:''};
        this.modelTest=null;this.modelNotice='';
        return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'模型配置暂时无法加载。');return false;}
      finally{this.modelLoading=false;}
    },
    chooseModelProvider(id) {
      const preset=(this.modelConfig?.presets||[]).find(item=>item.id===id);
      if(!preset)return;
      const changed=this.modelForm.provider!==preset.id;
      this.modelForm.provider=preset.id;
      this.modelForm.protocol=preset.protocol;
      this.modelForm.baseUrl=preset.baseUrl;
      if(changed||!this.modelForm.model||!(preset.models||[]).includes(this.modelForm.model))this.modelForm.model=preset.defaultModel||'';
      this.modelForm.apiKey='';
      this.modelTest=null;this.modelNotice='';
    },
    chooseModelName(name) {
      this.modelForm.model=String(name||'');this.modelTest=null;this.modelNotice='';
    },
    async saveModelConfig() {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!this.accountId)return false;
      if(!this.modelForm.provider){this.notify('请选择模型供应商。');return false;}
      if(!this.modelForm.model.trim()){this.notify('请填写模型名称。');return false;}
      if(!this.modelForm.baseUrl.trim()){this.notify('请填写模型服务地址。');return false;}
      const expected=this.accountId,epoch=identityEpoch;
      this.modelSaving=true;this.modelNotice='';
      try{
        const {response,payload}=await this.isolatedRequest('/api/admin/model',{method:'PUT',
          body:JSON.stringify({provider:this.modelForm.provider,protocol:this.modelForm.protocol,
            model:this.modelForm.model.trim(),baseUrl:this.modelForm.baseUrl.trim(),apiKey:this.modelForm.apiKey})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'模型配置保存失败。');
        this.modelConfig=payload;this.modelForm.apiKey='';this.modelTest=null;
        this.modelNotice='已保存。新配置会用于下一次提问与课程草案生成。';
        await this.refreshServiceStatus();
        return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.modelNotice=error.message||'模型配置保存失败。';return false;}
      finally{this.modelSaving=false;}
    },
    async testModelConfig() {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!this.accountId)return false;
      if(!this.modelForm.provider||!this.modelForm.model.trim()){this.notify('请先选择供应商并填写模型名称。');return false;}
      const expected=this.accountId,epoch=identityEpoch;
      this.modelTesting=true;this.modelTest=null;this.modelNotice='';
      try{
        const {response,payload}=await this.isolatedRequest('/api/admin/model/test',{method:'POST',
          body:JSON.stringify({provider:this.modelForm.provider,protocol:this.modelForm.protocol,
            model:this.modelForm.model.trim(),baseUrl:this.modelForm.baseUrl.trim(),apiKey:this.modelForm.apiKey})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'连接测试未能完成。');
        this.modelTest=payload;
        this.modelNotice=payload.ok?'连接成功，可以保存这套配置。':'连接失败，请根据错误提示检查供应商、模型名、服务地址与密钥。';
        return payload.ok===true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.modelNotice=error.message||'连接测试未能完成。';return false;}
      finally{this.modelTesting=false;}
    },
    async resetModelConfig() {
      if(this.accountMode!=='isolated'||this.role!=='admin'||!this.accountId)return false;
      const expected=this.accountId,epoch=identityEpoch;
      this.modelSaving=true;this.modelNotice='';
      try{
        const {response,payload}=await this.isolatedRequest('/api/admin/model/reset',{method:'POST'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'无法恢复环境变量配置。');
        this.modelConfig=payload;this.modelForm={provider:payload.provider||'deepseek',protocol:payload.protocol||'openai',
          model:payload.model||'',baseUrl:payload.baseUrl||'',apiKey:''};
        this.modelTest=null;this.modelNotice='已删除服务器保存的配置，恢复为 .env 中的模型设置。';
        await this.refreshServiceStatus();
        return true;
      }catch(error){if(epoch===identityEpoch&&this.accountId===expected)this.modelNotice=error.message||'无法恢复环境变量配置。';return false;}
      finally{this.modelSaving=false;}
    },
    async loadCourses(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||!expected)return false;
      this.courseLoading=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses',{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取课程列表。');
        this.courses=Array.isArray(payload.courses)?payload.courses:[];
        if(!this.courses.some(c=>c.id===this.courseId)){
          this.courseId=this.courses.find(c=>c.id==='course-open-source-practice')?.id||this.courses[0]?.id||'';
        }
        if(this.courseId)await this.loadCourseDetail(this.courseId,expected,epoch);
        else this.courseDetail=null;
        return true;
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.storageWarning=error.message||'课程列表暂时无法加载。';
        return false;
      }finally{if(epoch===identityEpoch)this.courseLoading=false;}
    },
    async loadCourseDetail(courseId=this.courseId, expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||!expected||!courseId)return false;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses/'+encodeURIComponent(courseId),{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return false;
        if(!response.ok)throw new Error(payload.error||'无法读取课程信息。');
        this.courseDetail={course:payload.course,documents:payload.documents,objectives:payload.objectives,assessments:payload.assessments,
          matrix:payload.matrix,canEdit:payload.canEdit===true,
          scores:Array.isArray(payload.scores)?payload.scores:[],students:Array.isArray(payload.students)?payload.students:[]};
        this.students=this.courseDetail.students;this.assessments=this.courseDetail.assessments;
        return true;
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'课程信息暂时无法加载。');
        return false;
      }
    },
    selectCourse(courseId) {
      if(this.busy)return;
      const id=typeof courseId==='string'?courseId:'';
      if(id&&!this.courses.some(c=>c.id===id))return;
      if(id===this.courseId){if(id&&!this.courseDetail)this.loadCourseDetail(id);return;}
      this.courseId=id;this.courseDetail=null;this.students=[];this.assessments=[];this.scoreNotice='';
      this.messages=[];this.activeMessageId='';this.activeSessionId=uid();
      this.sidebarOpen=false;
      if(!id){this.view='chat';return;}
      if(this.view!=='analytics'&&this.view!=='studio'&&this.view!=='agent'&&this.view!=='briefing')this.view='chat';
      this.loadCourseDetail(id);
      if(this.role==='teacher')this.loadTeacherQuestions();
      if(this.view==='briefing')this.loadBriefing();
    },
    async openBriefing() {
      this.view='briefing';
      await this.loadBriefing();
    },
    async loadBriefing(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||!expected)return false;
      const courseId=this.courseId||'';
      this.briefingLoading=true;this.briefingError='';
      try{
        const query=courseId?'?courseId='+encodeURIComponent(courseId):'';
        const {response,payload}=await this.isolatedRequest('/api/briefing'+query,{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return false;
        if(!response.ok)throw new Error(payload.error||'今日简报暂时无法生成。');
        this.briefing=payload;
        return true;
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected&&this.courseId===courseId)this.briefingError=error.message||'今日简报暂时无法生成，请稍后重试。';
        return false;
      }finally{if(epoch===identityEpoch)this.briefingLoading=false;}
    },
    async runBriefingAction(action) {
      if(!action||this.agentBusy)return;
      if(action.view==='model'){this.view='model';await this.loadModelConfig();return;}
      if(action.view==='admin'){this.view='admin';await this.loadAdminOverview();return;}
      if(!action.prompt)return;
      await this.openAgent();
      await this.sendAgent(action.prompt);
    },
    async askBriefingQuestion(question) {
      const clean=String(question||'').trim();
      if(!clean)return;
      if(this.role==='student'){await this.send(clean);return;}
      await this.openAgent();
      await this.sendAgent(clean);
    },
    async openStudio() {
      this.view='studio';
      await this.loadCourses();
      if(this.role==='teacher')await this.loadTeacherQuestions();
    },
    async newCourse() {
      if(this.design&&!window.confirm('当前有未保存的课程草案，重新开始会丢弃。继续？'))return;
      this.resetDraft();
      await this.openStudio();
    },
    async openAgent() {
      this.view='agent';
      if(this.role==='teacher'&&!this.teacherDataLoaded)await this.loadTeacherQuestions();
      await this.loadAgentHabits();
    },
    async loadAgentHabits(force=false) {
      if(this.accountMode!=='isolated'||!this.accountId||(this.agentHabitsLoaded&&!force))return;
      const expected=this.accountId,epoch=identityEpoch;
      try{
        const {response,payload}=await this.isolatedRequest('/api/teaching/habits',{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(response.ok)this.agentHabits=Array.isArray(payload.habits)?payload.habits.filter(item=>item&&typeof item.phrase==='string'):[];
      }catch(_){ }
      finally{if(epoch===identityEpoch&&this.accountId===expected)this.agentHabitsLoaded=true;}
    },
    scrollAgent() {
      this.$nextTick(()=>{const thread=document.querySelector('.agent-chat-scroll');if(thread)thread.scrollTop=thread.scrollHeight;});
    },
    async sendAgent(text) {
      const message=typeof text==='string'&&text.trim()?text.trim():this.agentDraft.trim();
      if(!message||this.agentBusy)return;
      this.agentDraft='';this.agentError='';this.agentNotice='';
      const stamp=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
      const history=this.agentMessages.slice(-8).map(item=>({role:item.role==='user'?'user':'assistant',text:String(item.text||'')})).filter(item=>item.text);
      this.agentMessages.push({id:uid(),role:'user',text:message,time:stamp});
      this.scrollAgent();
      this.agentBusy=true;
      const expected=this.accountId,epoch=identityEpoch,courseId=this.courseId;
      try{
        const {response,payload}=await this.isolatedRequest('/api/teaching/agent',{method:'POST',body:JSON.stringify({message,courseId:courseId||undefined,history})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'教学助手暂时无法处理。');
        const item={id:uid(),role:'agent',text:payload.reply||'',cards:Array.isArray(payload.cards)?payload.cards:[],
          table:payload.table||null,list:payload.list||null,meta:payload.meta||'',proposal:payload.proposal||null,
          clarify:payload.clarify||null,credentials:payload.credentials||null,time:stamp};
        this.agentMessages.push(item);
        if(item.proposal)this.agentProposal=item.proposal;
        if(this.agentMessages.length>40)this.agentMessages=this.agentMessages.slice(-40);
        this.loadAgentHabits(true);
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.agentError=error.message||'教学助手暂时无法处理，请稍后重试。';
      }finally{
        if(epoch===identityEpoch)this.agentBusy=false;
        this.scrollAgent();
      }
    },
    async confirmAgent(approve, proposalIdValue) {
      const proposalId=proposalIdValue||this.agentProposal?.id;
      if(!proposalId||this.agentBusy)return;
      this.agentBusy=true;this.agentError='';
      const expected=this.accountId,epoch=identityEpoch;
      const stamp=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
      try{
        const {response,payload}=await this.isolatedRequest('/api/teaching/agent/confirm',{method:'POST',body:JSON.stringify({proposalId,approve:approve===true})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'操作未能完成。');
        this.agentMessages.push({id:uid(),role:'agent',text:payload.reply||'',cards:[],table:payload.table||null,list:null,meta:payload.meta||'',
          proposal:null,credentials:payload.credentials||null,time:stamp});
        this.agentProposal=null;
        if(payload.courseId){
          await this.loadCourses(expected,epoch);
          if(epoch===identityEpoch&&this.accountId===expected)this.selectCourse(payload.courseId);
        }else if(this.courseId){
          await this.loadCourseDetail(this.courseId,expected,epoch);
        }
        if(this.role==='teacher')await this.loadTeacherQuestions(expected,epoch);
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.agentError=error.message||'操作未能完成，请重试。';
      }finally{if(epoch===identityEpoch)this.agentBusy=false;this.scrollAgent();}
    },
    askAgentOption(option) {
      if(!option||this.agentBusy)return;
      const prompt=String(option.prompt||option.label||'').trim();
      if(prompt)this.sendAgent(prompt);
    },
    resetAgent() {
      if(this.agentBusy)return;
      this.agentMessages=[];this.agentError='';this.agentNotice='';this.agentProposal=null;this.agentDraft='';
    },
    pickAgentRoster(event) {
      const file=event?.target?.files?.[0];
      if(!file)return;
      this.agentRosterNotice='';
      if(file.size>2*1024*1024){this.notify('名单文件不能超过 2 MB。');return;}
      const reader=new FileReader();
      reader.onload=()=>{this.agentRosterFile=String(reader.result||'');this.agentRosterName=file.name;this.agentRosterPreview=null;};
      reader.onerror=()=>{this.agentRosterNotice='文件读取失败，请重新选择。';};
      reader.readAsDataURL(file);
    },
    async previewAgentRoster() {
      if(this.agentRosterBusy)return;
      if(!this.agentRosterFile&&!this.agentRosterText.trim()){this.notify('请先选择 Excel/CSV 文件，或粘贴学生名单。');return;}
      this.agentRosterBusy=true;this.agentRosterNotice='';this.agentRosterPreview=null;
      const expected=this.accountId,epoch=identityEpoch;
      try{
        const {response,payload}=await this.isolatedRequest('/api/teaching/roster/preview',{method:'POST',body:JSON.stringify({
          filename:this.agentRosterName||'粘贴名单.csv',
          contentBase64:this.agentRosterFile||undefined,
          text:this.agentRosterText.trim()||undefined,
          className:this.agentRosterClass.trim()||undefined,
          password:this.agentRosterPassword.trim()||undefined
        })},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'名单解析失败。');
        this.agentRosterPreview=payload;
        this.agentRosterClass=payload.className||this.agentRosterClass;
        this.agentRosterNotice='';
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.agentRosterNotice=error.message||'名单解析失败，请检查文件格式。';
      }finally{if(epoch===identityEpoch)this.agentRosterBusy=false;}
    },
    async confirmAgentRoster() {
      if(!this.agentRosterPreview?.token||this.agentRosterBusy)return;
      const token=this.agentRosterPreview.token;
      this.agentRosterBusy=true;this.agentRosterNotice='';
      const expected=this.accountId,epoch=identityEpoch;
      const stamp=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
      try{
        const {response,payload}=await this.isolatedRequest('/api/teaching/roster/confirm',{method:'POST',body:JSON.stringify({token})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'名单创建失败。');
        this.agentMessages.push({id:uid(),role:'agent',text:payload.reply||'',cards:[],table:payload.table||null,list:null,
          meta:payload.meta||'',proposal:null,credentials:payload.credentials||null,time:stamp});
        this.agentRosterPreview=null;this.agentRosterFile='';this.agentRosterName='';this.agentRosterText='';
        if(this.role==='teacher')await this.loadTeacherQuestions(expected,epoch);
        this.scrollAgent();
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.agentRosterNotice=error.message||'名单创建失败，请重试。';
      }finally{if(epoch===identityEpoch)this.agentRosterBusy=false;}
    },
    cancelAgentRoster() {this.agentRosterPreview=null;this.agentRosterNotice='';},
    copyAgentPassword(password) {
      if(!password)return;
      navigator.clipboard?.writeText(password).then(()=>this.notify('初始密码已复制，请及时发给学生。')).catch(()=>this.notify('无法访问剪贴板，请手动选中密码复制。'));
    },
    async loadNotifications(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||!expected)return false;
      this.notificationsLoading=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/notifications',{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return false;
        if(!response.ok)return false;
        this.notifications=Array.isArray(payload.notifications)?payload.notifications:[];
        this.unreadCount=Number.isInteger(payload.unreadCount)?payload.unreadCount:this.notifications.filter(item=>!item.readAt).length;
        return true;
      }catch(_){return false;}
      finally{if(epoch===identityEpoch&&this.accountId===expected)this.notificationsLoading=false;}
    },
    toggleNotifications() {
      this.notificationsOpen=!this.notificationsOpen;
      if(this.notificationsOpen)this.loadNotifications();
    },
    notificationTime(timestamp) {
      const date=new Date(Number(timestamp));
      if(!Number.isFinite(date.getTime()))return '';
      return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
    },
    async readNotification(item) {
      if(!item)return;
      this.notificationsOpen=false;
      if(!item.readAt){
        try{
          const {response,payload}=await this.isolatedRequest('/api/notifications/read',{method:'POST',body:JSON.stringify({id:item.id})});
          if(response.ok&&Number.isInteger(payload.unreadCount))this.unreadCount=payload.unreadCount;
        }catch(_){ }
      }
      this.notifications=this.notifications.map(entry=>entry.id===item.id?{...entry,readAt:entry.readAt||Date.now()}:entry);
      if(item.assignmentId){
        if(item.courseId&&item.courseId!==this.courseId&&this.courses.some(course=>course.id===item.courseId)){
          this.courseId=item.courseId;this.courseDetail=null;this.students=[];this.assessments=[];
          await this.loadCourseDetail(item.courseId);
        }
        this.view='assignments';
        await this.loadAssignments();
        await this.openAssignment(item.assignmentId);
      }else if(item.courseId&&item.courseId!==this.courseId){
        this.selectCourse(item.courseId);this.view='assignments';await this.loadAssignments();
      }
    },
    async readAllNotifications() {
      try{
        const {response,payload}=await this.isolatedRequest('/api/notifications/read',{method:'POST',body:JSON.stringify({all:true})});
        if(response.ok&&Number.isInteger(payload.unreadCount))this.unreadCount=payload.unreadCount;
        this.notifications=this.notifications.map(item=>({...item,readAt:item.readAt||Date.now()}));
      }catch(error){this.notify(error.message||'通知暂时无法标记。');}
    },
    async openAssignments() {
      this.view='assignments';this.notificationsOpen=false;this.assignmentNotice='';
      if(!this.courseId){this.assignments=[];this.assignmentsError='请先选择一门课程。';return;}
      await this.loadAssignments();
      if(this.assignments.length&&!this.assignments.some(item=>item.id===this.assignmentDetail?.id))await this.openAssignment(this.assignments[0].id);
    },
    async loadAssignments(expected=this.accountId, epoch=identityEpoch) {
      if(this.accountMode!=='isolated'||!expected||!this.courseId)return false;
      const courseId=this.courseId;
      this.assignmentsLoading=true;this.assignmentsError='';
      try{
        const query='?courseId='+encodeURIComponent(courseId);
        const {response,payload}=await this.isolatedRequest('/api/assignments'+query,{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return false;
        if(!response.ok)throw new Error(payload.error||'作业列表暂时无法加载。');
        this.assignments=Array.isArray(payload.assignments)?payload.assignments:[];
        if(Array.isArray(payload.notifications))this.notifications=payload.notifications;
        if(Number.isInteger(payload.unreadCount))this.unreadCount=payload.unreadCount;
        return true;
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected&&this.courseId===courseId)this.assignmentsError=error.message||'作业列表暂时无法加载。';
        return false;
      }finally{if(epoch===identityEpoch)this.assignmentsLoading=false;}
    },
    assignmentDueTime(timestamp) {
      if(timestamp===null||timestamp===undefined||timestamp==='')return NaN;
      if(typeof timestamp==='number')return timestamp;
      const text=String(timestamp);
      return /^\d+$/.test(text)?Number(text):Date.parse(text);
    },
    assignmentDueText(timestamp) {
      const date=new Date(this.assignmentDueTime(timestamp));
      if(!Number.isFinite(date.getTime()))return '未设置';
      return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
    },
    assignmentStatusText(assignment) {
      if(!assignment)return '';
      if(assignment.status==='closed')return '已结束';
      return this.assignmentDueTime(assignment.dueAt)>Date.now()?'进行中':'已截止';
    },
    resetAssignmentForm() {
      const date=new Date(Date.now()+7*24*3600*1000);
      const local=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
      this.assignmentForm={title:'',description:'',rubric:'',dueAt:local,maxScore:100,
        assessmentId:this.assessments?.[0]?.id||''};
      this.assignmentNotice='';
    },
    openAssignmentForm() {this.resetAssignmentForm();this.assignmentFormOpen=true;},
    async saveAssignment() {
      if(this.assignmentSaving||!this.courseId)return;
      const form=this.assignmentForm;
      if(!form.title.trim()){this.notify('请填写作业标题。');return;}
      const dueAt=Date.parse(form.dueAt);
      if(!Number.isFinite(dueAt)||dueAt<Date.now()-60000){this.notify('请选择未来的截止时间。');return;}
      const maxScore=Number(form.maxScore);
      if(!Number.isFinite(maxScore)||maxScore<1||maxScore>1000){this.notify('满分需要在 1 到 1000 之间。');return;}
      this.assignmentSaving=true;this.assignmentNotice='';
      const expected=this.accountId,epoch=identityEpoch,courseId=this.courseId;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments',{method:'POST',body:JSON.stringify({
          courseId,title:form.title.trim(),description:form.description.trim(),rubric:form.rubric.trim(),
          dueAt,maxScore,assessmentId:form.assessmentId||null})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return;
        if(!response.ok)throw new Error(payload.error||'作业发布失败。');
        this.assignmentFormOpen=false;
        this.assignmentNotice='作业已发布，学生会在通知中收到提醒。';
        await this.loadAssignments(expected,epoch);
        if(payload.assignment?.id)await this.openAssignment(payload.assignment.id,expected,epoch);
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'作业发布失败，请重试。');
      }finally{if(epoch===identityEpoch)this.assignmentSaving=false;}
    },
    async openAssignment(id, expected=this.accountId, epoch=identityEpoch) {
      if(!id||this.accountMode!=='isolated'||!expected)return false;
      const courseId=this.courseId;
      this.assignmentDetailLoading=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(id),{method:'GET'},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return false;
        if(!response.ok)throw new Error(payload.error||'作业详情暂时无法加载。');
        const review={};
        for(const item of payload.assignment?.submissions||[])review[item.id]={score:item.score===null?'':item.score,feedback:item.feedback||''};
        this.assignmentReview=review;
        this.assignmentDetail=payload.assignment;
        this.assignmentSubmitText=this.assignmentDetail?.mySubmission?.content||'';
        return true;
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'作业详情暂时无法加载。');
        return false;
      }finally{if(epoch===identityEpoch)this.assignmentDetailLoading=false;}
    },
    async refreshAssignmentDetail() {
      if(this.assignmentDetail?.id)await this.openAssignment(this.assignmentDetail.id);
    },
    async remindAssignment(item) {
      if(!item?.id||this.assignmentReminding)return;
      this.assignmentReminding=true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(item.id)+'/remind',{method:'POST',body:JSON.stringify({message:'请尽快完成并提交。'})});
        if(!response.ok)throw new Error(payload.error||'提醒发送失败。');
        this.notify(payload.notice||'已发送提醒。');
        await this.loadAssignments();
        await this.refreshAssignmentDetail();
      }catch(error){this.notify(error.message||'提醒发送失败，请重试。');}
      finally{this.assignmentReminding=false;}
    },
    async closeAssignment(item) {
      if(!item?.id)return;
      if(!window.confirm('结束这份作业后，学生将不能继续提交。确定结束？'))return;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(item.id),{method:'PUT',body:JSON.stringify({status:'closed'})});
        if(!response.ok)throw new Error(payload.error||'作业结束失败。');
        this.assignmentNotice='作业已结束，仍可查看已有提交与评分。';
        await this.loadAssignments();
        await this.refreshAssignmentDetail();
      }catch(error){this.notify(error.message||'作业结束失败，请重试。');}
    },
    async submitAssignment() {
      const detail=this.assignmentDetail;
      if(!detail?.id||this.assignmentSubmitting)return;
      const content=this.assignmentSubmitText.trim();
      if(!content){this.notify('请先填写作业内容。');return;}
      this.assignmentSubmitting=true;this.assignmentNotice='';
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(detail.id)+'/submit',{method:'POST',body:JSON.stringify({content})});
        if(!response.ok)throw new Error(payload.error||'作业提交失败。');
        const submission=payload.submission||{};
        this.assignmentNotice=(payload.notice||'作业已提交。')
          +(submission.needsReview?' 已进入教师复核队列。':'')
          +(payload.late?' 本次提交晚于截止时间。':'');
        await this.loadAssignments();
        await this.openAssignment(detail.id);
      }catch(error){this.notify(error.message||'作业提交失败，请重试。');}
      finally{this.assignmentSubmitting=false;}
    },
    reviewDraft(submission) {
      if(!submission?.id)return {score:'',feedback:''};
      if(!this.assignmentReview[submission.id])this.assignmentReview[submission.id]={score:submission.score===null||submission.score===undefined?'':submission.score,feedback:submission.feedback||''};
      return this.assignmentReview[submission.id];
    },
    async saveAssignmentGrade(submission) {
      if(!submission?.id||this.assignmentGradingId)return;
      const draft=this.reviewDraft(submission);
      const score=Number(draft.score);
      const maxScore=Number(this.assignmentDetail?.maxScore||100);
      if(draft.score===''||draft.score===null||!Number.isFinite(score)||score<0||score>maxScore){this.notify('分数需要在 0 到 '+maxScore+' 之间。');return;}
      this.assignmentGradingId=submission.id;
      const wasReview=submission.needsReview===true;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(this.assignmentDetail.id)+'/submissions/'+encodeURIComponent(submission.id),{method:'PUT',body:JSON.stringify({score,feedback:draft.feedback||''})});
        if(!response.ok)throw new Error(payload.error||'评分保存失败。');
        this.assignmentNotice=wasReview?'复核完成：分数与评语已确认，成绩册已同步。':'评分已保存，成绩册已同步。';
        await this.loadAssignments();
        await this.openAssignment(this.assignmentDetail.id);
      }catch(error){this.notify(error.message||'评分保存失败，请重试。');}
      finally{this.assignmentGradingId='';}
    },
    async autoGradeSubmission(submission) {
      if(!submission?.id||this.assignmentGradingId)return;
      this.assignmentGradingId=submission.id;
      try{
        const {response,payload}=await this.isolatedRequest('/api/assignments/'+encodeURIComponent(this.assignmentDetail.id)+'/grade',{method:'POST',body:JSON.stringify({submissionId:submission.id})});
        if(!response.ok)throw new Error(payload.error||'自动批改失败。');
        this.assignmentNotice=payload.notice||'已重新自动批改，请复核后确认。';
        await this.loadAssignments();
        await this.openAssignment(this.assignmentDetail.id);
      }catch(error){this.notify(error.message||'自动批改失败，请重试。');}
      finally{this.assignmentGradingId='';}
    },
    async openAnalytics() {
      this.view='analytics';
      if(this.courseId)await this.loadCourseDetail(this.courseId);
      if(this.role==='teacher')await this.loadTeacherQuestions();
    },
    scoreOf(studentId, assessmentId) {
      const row=(this.courseDetail?.scores||[]).find(item=>item.assessmentId===assessmentId&&item.userId===studentId);
      return row&&typeof row.score==='number'?row.score:'';
    },
    async saveScore(studentId, assessmentId, value) {
      if(!this.courseId||this.scoreSaving)return;
      const assessment=(this.assessments||[]).find(item=>item.id===assessmentId);
      if(!assessment)return;
      const raw=String(value??'').trim();
      const score=raw===''?null:Number(raw);
      if(score!==null&&(!Number.isFinite(score)||score<0||score>assessment.maxScore)){this.notify('成绩需在 0 到满分之间。');return;}
      this.scoreSaving=true;this.scoreNotice='';
      const expected=this.accountId,epoch=identityEpoch,courseId=this.courseId;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses/'+encodeURIComponent(courseId)+'/scores',{method:'PUT',body:JSON.stringify({scores:[{assessmentId,userId:studentId,score}]})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return;
        if(!response.ok)throw new Error(payload.error||'成绩保存失败。');
        await this.loadCourseDetail(courseId,expected,epoch);
        if(epoch===identityEpoch&&this.courseId===courseId)this.scoreNotice=score===null?'已清除该成绩。':'成绩已保存，达成度已更新。';
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'成绩保存失败，请重试。');
      }finally{if(epoch===identityEpoch)this.scoreSaving=false;}
    },
    toggleScoreImport() {this.scoreImportOpen=!this.scoreImportOpen;this.scoreImportNotice='';},
    parseScoreTable(text) {
      const lines=String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
      if(lines.length<2)throw new Error('请至少粘贴表头和一行成绩。');
      const rows=lines.map(line=>{
        const cells=[];let current='',quoted=false;
        for(let i=0;i<line.length;i++){
          const ch=line[i];
          if(ch==='"'){if(quoted&&line[i+1]==='"'){current+='"';i++;}else quoted=!quoted;}
          else if((ch===','||ch==='\t')&&!quoted){cells.push(current);current='';}
          else current+=ch;
        }
        cells.push(current);
        return cells.map(cell=>cell.trim());
      });
      const header=rows[0];
      if(header.length<2)throw new Error('表头至少需要一列学生标识和一个考核点。');
      const normalize=value=>String(value||'').replace(/\s+/g,'');
      const columns=header.slice(1).map((name,index)=>{
        const assessment=(this.assessments||[]).find(item=>normalize(item.name)===normalize(name));
        if(!assessment)throw new Error('表头「'+name+'」不是本课程的考核点。');
        return {assessment,index};
      });
      const scores=[];
      rows.slice(1).forEach((row,rowIndex)=>{
        const key=row[0]||'';
        if(!key)return;
        const student=(this.students||[]).find(item=>item.username===key||item.displayName===key);
        if(!student)throw new Error('第 '+(rowIndex+2)+' 行「'+key+'」不在本课程学生名单中。');
        columns.forEach(column=>{
          const raw=String(row[column.index+1]??'').trim();
          if(!raw)return;
          const score=Number(raw);
          if(!Number.isFinite(score)||score<0||score>column.assessment.maxScore)throw new Error('第 '+(rowIndex+2)+' 行「'+column.assessment.name+'」成绩需在 0 到 '+column.assessment.maxScore+' 之间。');
          scores.push({assessmentId:column.assessment.id,userId:student.id,score});
        });
      });
      if(!scores.length)throw new Error('没有解析到可导入的成绩。');
      return scores;
    },
    async importScores() {
      if(!this.courseId||this.scoreImporting)return;
      let scores;
      try{scores=this.parseScoreTable(this.scoreImportText);}catch(error){this.scoreImportNotice=error.message;return;}
      this.scoreImporting=true;this.scoreImportNotice='';
      const expected=this.accountId,epoch=identityEpoch,courseId=this.courseId;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses/'+encodeURIComponent(courseId)+'/scores',{method:'PUT',body:JSON.stringify({scores})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected||this.courseId!==courseId)return;
        if(!response.ok)throw new Error(payload.error||'成绩导入失败。');
        await this.loadCourseDetail(courseId,expected,epoch);
        if(epoch===identityEpoch&&this.courseId===courseId){
          this.scoreImportNotice='';
          this.scoreNotice='已导入 '+scores.length+' 条成绩，达成度已更新。';
          this.scoreImportOpen=false;
        }
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.scoreImportNotice=error.message||'成绩导入失败，请重试。';
      }finally{if(epoch===identityEpoch)this.scoreImporting=false;}
    },
    achievementLabel(value) { return window.CourseAchievement.label(value); },
    achievementStatus(status) { return window.CourseAchievement.statusLabel(status); },
    async exportAchievementReport() {
      if(!['teacher','admin'].includes(this.role)||this.reportExporting)return;
      if(!this.courseDetail){this.notify('请先选择要导出报告的课程。');return;}
      if(!this.achievement.summary.hasData){this.notify('还没有成绩数据，录入成绩后再导出报告。');return;}
      this.reportExporting=true;
      let url, link;
      try {
        const generatedAt=new Date();
        const blob=window.CourseReport.createAchievement({course:this.courseDetail.course,achievement:this.achievement,
          objectives:this.courseDetail.objectives,assessments:this.courseDetail.assessments,
          students:this.courseDetail.students,scores:this.courseDetail.scores,
          scopeLabel:this.courseDetail.course?.className||'全部学生',generatedAt});
        url=URL.createObjectURL(blob);
        link=document.createElement('a');link.href=url;
        link.download=window.CourseReport.achievementFilename(generatedAt,this.courseDetail.course?.title||'课程');
        document.body.appendChild(link);link.click();
        this.notify('达成度报告已生成，请查看浏览器下载。');
      } catch (_) {this.notify('报告生成失败，请重试；当前成绩与计算结果已保留。');}
      finally {link?.remove();if(url)setTimeout(()=>URL.revokeObjectURL(url),30000);this.reportExporting=false;}
    },
    resetDraft() {
      this.design=null;this.studioNotice='';
      this.draftInput={title:'',subject:'',description:'',syllabus:'',visibility:'class',classId:''};
    },
    normalizeDesign(draft) {
      const source=draft&&typeof draft==='object'?draft:{};
      const objectives=(Array.isArray(source.objectives)?source.objectives:[]).slice(0,10).map((item,index)=>({
        code:String(item?.code||('目标'+(index+1))).slice(0,20),
        description:String(item?.description||'').slice(0,300),
        weight:Number.isFinite(Number(item?.weight))?Number(item.weight):0
      }));
      while(objectives.length<2)objectives.push({code:'目标'+(objectives.length+1),description:'',weight:0});
      const assessments=(Array.isArray(source.assessments)?source.assessments:[]).slice(0,10).map(item=>{
        const byCode=new Map((Array.isArray(item?.objectives)?item.objectives:[]).map(o=>[String(o?.code||''),Number(o?.weight)||0]));
        return {name:String(item?.name||'考核点').slice(0,40),
          kind:['homework','quiz','lab','midterm','final','project','participation'].includes(item?.kind)?item.kind:'homework',
          maxScore:Number.isFinite(Number(item?.maxScore))&&Number(item.maxScore)>0?Number(item.maxScore):100,
          objectives:objectives.map(o=>({code:o.code,weight:byCode.get(o.code)||0}))};
      });
      if(!assessments.length)assessments.push({name:'平时作业',kind:'homework',maxScore:100,objectives:objectives.map(o=>({code:o.code,weight:0}))});
      const documents=(Array.isArray(source.documents)?source.documents:[]).slice(0,30).map((item,index)=>({
        title:String(item?.title||('资料 '+(index+1))).slice(0,120),
        section:String(item?.section||'').slice(0,120),
        text:String(item?.text||'')
      }));
      const profile=source.profile&&typeof source.profile==='object'?source.profile:{};
      return {title:String(source.title||this.draftInput.title||'').slice(0,60),subject:String(source.subject||'').slice(0,40),
        description:String(source.description||'').slice(0,1000),
        profile:{persona:String(profile.persona||'').slice(0,500),scope:String(profile.scope||'').slice(0,1200),
          valueOrientation:String(profile.valueOrientation||'').slice(0,1200),
          objectives:objectives.map(o=>({code:o.code,description:o.description,weight:o.weight}))},
        objectives,assessments,documents,fallback:source.fallback===true};
    },
    async generateDraft() {
      if(this.draftLoading)return;
      const input=this.draftInput;
      if(!input.title.trim()){this.notify('请先填写课程名称。');return;}
      if(this.accountMode!=='isolated'||!this.accountId){this.notify('请登录教师账号后再生成课程设计。');return;}
      this.draftLoading=true;this.studioNotice='';this.design=null;
      const expected=this.accountId,epoch=identityEpoch;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses/draft',{method:'POST',
          body:JSON.stringify({title:input.title.trim(),subject:input.subject.trim(),description:input.description.trim(),syllabus:input.syllabus.trim()})},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'课程设计生成失败。');
        this.design=this.normalizeDesign(payload.draft);
        if(payload.draft?.fallback||payload.fallback)this.studioNotice=typeof payload.notice==='string'&&payload.notice?payload.notice:'未配置模型密钥，已用通用模板生成草案，请补充课程资料后发布。';
        else this.studioNotice='草案已生成，请核对课程目标、权重与资料范围后再发布。';
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'课程设计生成失败，请重试。');
      }finally{if(epoch===identityEpoch)this.draftLoading=false;}
    },
    addObjective() {
      if(!this.design||this.design.objectives.length>=10)return;
      const code='目标'+(this.design.objectives.length+1);
      this.design.objectives.push({code,description:'',weight:0});
      this.design.assessments.forEach(item=>item.objectives.push({code,weight:0}));
    },
    removeObjective(index) {
      if(!this.design||this.design.objectives.length<=2)return;
      const removed=this.design.objectives.splice(index,1)[0];
      if(!removed)return;
      this.design.assessments.forEach(item=>{item.objectives=item.objectives.filter(o=>o.code!==removed.code);});
    },
    addAssessment() {
      if(!this.design||this.design.assessments.length>=10)return;
      this.design.assessments.push({name:'新考核点',kind:'homework',maxScore:100,
        objectives:this.design.objectives.map(o=>({code:o.code,weight:0}))});
    },
    removeAssessment(index) {
      if(!this.design||this.design.assessments.length<=1)return;
      this.design.assessments.splice(index,1);
    },
    addDraftDocument() {
      if(!this.design||this.design.documents.length>=30)return;
      this.design.documents.push({title:'新资料',section:'',text:''});
    },
    removeDraftDocument(index) {
      if(!this.design)return;
      this.design.documents.splice(index,1);
    },
    async saveCourse() {
      if(!this.design||this.courseSaving)return;
      const documents=this.design.documents.map(d=>({title:d.title.trim().slice(0,120),section:d.section.trim().slice(0,120),text:d.text.trim()})).filter(d=>d.text.length>=20);
      if(!documents.length){this.notify('请至少保留一条不少于 20 字的课程资料，学生端才能检索到本课程内容。');return;}
      if(this.design.objectives.some(o=>!o.description.trim())){this.notify('请补全每条课程目标的描述。');return;}
      if(!this.design.assessments.length){this.notify('请至少保留一个考核点。');return;}
      if(this.draftInput.visibility==='class'&&!this.draftInput.classId){
        this.notify('请选择要发布到的班级；如果还没有班级，可先选择“所有登录用户可见”。');return;
      }
      this.courseSaving=true;
      const expected=this.accountId,epoch=identityEpoch;
      try{
        const {response,payload}=await this.isolatedRequest('/api/courses',{method:'POST',body:JSON.stringify({
          title:this.design.title.trim(),subject:this.design.subject.trim(),description:this.design.description.trim(),
          profile:this.design.profile,objectives:this.design.objectives,assessments:this.design.assessments,documents,
          visibility:this.draftInput.visibility==='all'?'all':'class',
          classId:this.draftInput.visibility==='class'?(this.draftInput.classId||''):''
        })},expected);
        if(epoch!==identityEpoch||this.accountId!==expected)return;
        if(!response.ok)throw new Error(payload.error||'课程保存失败。');
        const created=payload.course;
        this.notify('课程已发布，可在顶栏切换到这门课程。');
        this.design=null;this.studioNotice='';
        await this.loadCourses(expected,epoch);
        if(created?.id){this.courseId=created.id;await this.loadCourseDetail(created.id,expected,epoch);this.view='chat';}
      }catch(error){
        if(epoch===identityEpoch&&this.accountId===expected)this.notify(error.message||'课程保存失败，请重试。');
      }finally{if(epoch===identityEpoch)this.courseSaving=false;}
    },
    normalizeAnswer(payload) {
      if(!payload || !payload.answer || !Array.isArray(payload.sources))throw new Error('bad response');
      const a=payload.answer;
      if(!Array.isArray(a.paragraphs)||!Array.isArray(a.bullets)||!Array.isArray(a.sourceIds)||!Array.isArray(a.followups))throw new Error('bad response');
      const sources=payload.sources.filter(s=>s&&typeof s.id==='string'&&typeof s.title==='string'&&typeof s.text==='string').map(s=>({
        id:s.id,title:s.title,chapterId:'basics',section:typeof s.section==='string'?s.section:'课程资料',text:s.text,
        sourceId:typeof s.sourceId==='string'?s.sourceId:'',sourceFile:typeof s.sourceFile==='string'?s.sourceFile:'',
        enabled:true,custom:false,origin:typeof s.origin==='string'?s.origin:'archive'
      }));
      const available=new Set(sources.map(s=>s.id));
      if(a.sourceIds.some(id=>typeof id!=='string'||!available.has(id)))throw new Error('invalid citations');
      const strings=xs=>xs.every(x=>typeof x==='string');
      if(!strings(a.paragraphs)||!strings(a.bullets)||!strings(a.followups)||typeof a.supported!=='boolean')throw new Error('bad response');
      const sectionKinds=new Set(['course','general','notice']);
      let sections=[];
      if(a.sections!==undefined){
        if(!Array.isArray(a.sections)||a.sections.length>4||!['course','general','mixed','insufficient'].includes(a.basis))throw new Error('bad response');
        sections=a.sections.map(section=>{
          if(!section||!sectionKinds.has(section.kind)||!Array.isArray(section.paragraphs)||!Array.isArray(section.bullets)||!strings(section.paragraphs)||!strings(section.bullets)||section.paragraphs.length>6||section.bullets.length>6)throw new Error('bad response');
          return {kind:section.kind,paragraphs:section.paragraphs.slice(0,6),bullets:section.bullets.slice(0,6)};
        });
      }
      return {answer:{
        paragraphs:a.paragraphs.slice(0,6),bullets:a.bullets.slice(0,8),sourceIds:a.sourceIds.slice(0,6),
        value:typeof a.value==='string'?a.value:'',valueTitle:typeof a.valueTitle==='string'?a.valueTitle:'',
        valueRevision:Number.isInteger(a.valueRevision)?a.valueRevision:2,followups:a.followups.slice(0,3),
        supported:a.supported,label:typeof a.label==='string'?a.label:'课程问答',topic:typeof a.topic==='string'?a.topic:'',
        mode:a.mode==='model'?'model':'retrieval',basis:sections.length?a.basis:'',sections
      },sources};
    },
    appendAnswer(question, result, save=true) {
      const answer=result.answer;
      const sources=result.sources.filter(d=>answer.sourceIds.includes(d.id)).map(copy);
      const now=new Date();
      const message={id:uid(),question,answer,sources,time:now.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}),createdAt:now.toISOString(),authorRole:this.role,isDemo:false,courseId:this.courseId,feedback:''};
      this.messages=[...this.messages.slice(-39),message];this.activeMessageId=message.id;
      this.syncSession(); if(save)this.persist();
    },
    async send(question) {
      if(this.busy)return;
      const text=(typeof question==='string'?question:this.draft).trim();
      if(!text){this.error='先输入一个课程问题。';return;}
      if(text.length>1000){this.error='问题请控制在 1000 字以内。';return;}
      if(this.accountMode==='isolated'&&(!this.accountId||!this.demoUser)){this.clearIsolatedIdentity('请先登录，再提交课程问题。');return;}
      this.busy=true;this.error='';this.view='chat';
      this.signInRequired=false;
      const expected=this.accountMode==='isolated'?this.accountId:'';
      const sendEpoch=identityEpoch;
      const history=this.messages.slice(-4).map(m=>({question:m.question,answer:[...(m.answer.paragraphs||[]),...(m.answer.bullets||[])].join('\n').slice(0,1600)}));
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),65000);
      try {
        const headers={'Content-Type':'application/json','Accept':'application/json'};
        if(expected)headers['X-Expected-User-Id']=expected;
        const response=await fetch('/api/chat',{method:'POST',headers,body:JSON.stringify({question:text,history,courseId:this.courseId||undefined}),signal:controller.signal});
        let payload;
        try {payload=await response.json();} catch (_) {throw new Error('invalid response');}
        if(expected&&(sendEpoch!==identityEpoch||expected!==this.accountId))throw Object.assign(new Error('账号已切换，已丢弃旧请求结果。'),{code:'stale_identity'});
        if(response.status===409&&['identity_mismatch','identity_changed'].includes(payload?.code)){
          this.clearIsolatedIdentity('此浏览器中的账号已在其他标签页切换，请重新登录。');
          throw new Error('账号已在其他标签页切换，请重新登录。');
        }
        if(response.status===401&&payload?.code==='sign_in_required'){
          this.signInRequired=true;
          if(this.accountMode==='isolated')this.clearIsolatedIdentity('登录已过期，请重新登录。');
          else if(this.demoLoginEnabled){this.demoUser=null;this.guestMode=false;this.loginError='请登录体验账号后继续；也可使用 ChatGPT 登录。';this.entryOpen=true;this.$nextTick(()=>document.getElementById('demo-username')?.focus());}
          throw new Error('请先登录，再使用 DeepSeek 模型问答。');
        }
        if(response.status===401&&this.accountMode==='isolated')this.clearIsolatedIdentity('登录已过期，请重新登录。');
        if(!response.ok)throw new Error(typeof payload?.error==='string'?payload.error:'问答服务暂不可用，请重试。');
        if(expected&&(sendEpoch!==identityEpoch||expected!==this.accountId))throw Object.assign(new Error('账号已切换，已丢弃旧请求结果。'),{code:'stale_identity'});
        const result=this.normalizeAnswer(payload);
        this.appendAnswer(text,result);if(this.draft===text||!question)this.draft='';this.scrollToLast();
        this.refreshServiceStatus();
      } catch (error) {
        if(error?.code==='stale_identity')return;
        this.error=error?.name==='AbortError'?'回答超时，请稍后重试。你的问题已保留。':(error?.message==='Failed to fetch'?'问答服务连接失败，请确认服务已启动后重试。':error?.message==='invalid response'||error?.message==='bad response'||error?.message==='invalid citations'?'问答服务返回了无法识别的结果，请重试。':error?.message||'本次回答未完成，请重试。');
        if(!this.draft&&(!expected||this.accountId===expected))this.draft=text;
      }
      finally {clearTimeout(timeout);this.busy=false;}
    },
    scrollToLast() {this.$nextTick(()=>{const box=document.querySelector('.chat-scroll');if(box)box.scrollTo({top:this.messages.length<=1?0:box.scrollHeight,behavior:this.messages.length<=1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});},
    selectMessage(id) {if(this.messages.some(m=>m.id===id))this.activeMessageId=id;},
    docById(id, messageId=this.activeMessageId) {return this.messages.find(m=>m.id===messageId)?.sources?.find(d=>d.id===id) || this.docs.find(d=>d.id===id);},
    citedTitle(message,id) {const source=message?.sources?.find(item=>item.id===id);return source?.title || source?.section || '课程资料';},
    showSource(id) {
      const d=this.docById(id);if(!d){this.notify('这条回答没有可打开的资料。');return;}
      if(!this.sourceOpen)returnFocus=document.activeElement;this.activeSource=copy(d);this.sourceOpen=true;
      this.$nextTick(()=>document.querySelector('.source-dialog button')?.focus());
    },
    closeSource() {this.sourceOpen=false;this.activeSource=null;this.$nextTick(()=>returnFocus?.focus?.());},
    async setFeedback(id,value) {
      const m=this.messages.find(x=>x.id===id);if(!m)return;
      m.feedback=m.feedback===value?'':value;this.syncSession();
      if(!this.persist())return;
      if(this.accountMode==='isolated'){
        await isolatedWriteChain;
        if(this.storageWarning){this.notify('反馈暂未保存，请确认网络后重试。');return;}
      }
      this.notify(this.accountMode==='isolated'?(m.feedback?'反馈已保存到个人账号':'已取消这条反馈'):(m.feedback?'反馈已保存在当前浏览器':'已取消这条反馈'));
    },
    async exportChat() {
      const text=this.messages.map(m=>{
        const a=m.answer;
        const body=a.sections?.length?a.sections.map(section=>{
          const label=section.kind==='general'?'通用知识讲解':section.kind==='course'?'课程资料':'说明';
          return label+'：\n'+[...section.paragraphs,...section.bullets].join('\n');
        }).join('\n'):[...a.paragraphs,...a.bullets].join('\n');
        return '问题：'+m.question+'\n'+body+(a.value?'\n'+(a.valueTitle||'课程拓展')+'：'+a.value:'')+'\n回答模式：'+(a.mode==='model'?'DeepSeek 模型回答':a.mode==='retrieval'?'文档检索':'历史预置回答')+'\n课程资料引用：'+(m.sources.map(d=>d.title+' / '+d.section).join('；')||'无（通用知识讲解或未检索到资料）')+'\n';
      }).join('\n');
      try {await navigator.clipboard.writeText((this.activeCourse?.title||'开源软件协作实践')+' · 课程智能体\n\n'+text);this.notify('对话已复制，可粘贴到文档中。');}
      catch (_) {this.notify('无法访问剪贴板，请选中页面文字复制。');}
    },
    async exportAnalyticsReport() {
      if(this.role!=='teacher' || this.reportExporting)return;
      this.reportExporting=true;
      let url, link;
      try {
        const generatedAt=new Date();
        const source=this.accountMode==='isolated'?'authorized-classes':this.analyticsSource;
        const scopeLabel=this.accountMode==='isolated'?this.teacherClasses.map(item=>item.name).join('、'):'本机记录';
        const blob=window.CourseReport.create({analytics:this.analytics,source,scopeLabel,range:this.analyticsRange,category:this.analyticsFilter,generatedAt});
        url=URL.createObjectURL(blob);
        link=document.createElement('a');link.href=url;link.download=window.CourseReport.filename(generatedAt);
        document.body.appendChild(link);link.click();
        this.notify('Word 报告已生成，请查看浏览器下载。');
      } catch (_) {this.notify('报告生成失败，请重试；当前数据和筛选已保留。');}
      finally {link?.remove();if(url)setTimeout(()=>URL.revokeObjectURL(url),30000);this.reportExporting=false;}
    },
    notify(text) {clearTimeout(toastTimer);this.toast=text;toastTimer=setTimeout(()=>this.toast='',4000);},
    closeToast() {clearTimeout(toastTimer);this.toast='';},
    setAnalyticsSource(source) {
      if(this.role!=='teacher')return;
      if(this.accountMode==='isolated'){this.analyticsSource='actual';this.analyticsFilter='all';return;}
      this.analyticsSource=source==='sample'?'sample':'actual';this.analyticsFilter='all';
    },
    setAnalyticsFilter(id) {
      if(this.role!=='teacher')return;
      this.analyticsFilter=this.analyticsFilter===id?'all':id;
    }
  };
};