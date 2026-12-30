/* 课程目标达成度计算：与界面、Word 报告共用同一套口径。
 * 学生某目标达成度 = Σ(考核点对该目标的支撑权重 × 得分率) / Σ支撑权重（缺失成绩按 0 计）。
 * 课程某目标达成度 = 有成绩学生的平均值；课程总达成度 = 各目标按目标权重加权平均。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CourseAchievement = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_THRESHOLD = 0.65;
  const round = (value, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;
  const rate = (score, max) => (Number.isFinite(score) && Number.isFinite(max) && max > 0 ? Math.max(0, Math.min(1, score / max)) : null);

  function build(input = {}) {
    const objectives = Array.isArray(input.objectives) ? input.objectives.map(item => ({
      id: String(item.id || ''), code: String(item.code || ''), description: String(item.description || ''),
      weight: Number(item.weight) || 0,
    })) : [];
    const assessments = Array.isArray(input.assessments) ? input.assessments.map(item => ({
      id: String(item.id || ''), name: String(item.name || ''), kind: String(item.kind || ''),
      maxScore: Number(item.maxScore) || 0,
    })) : [];
    const students = Array.isArray(input.students) ? input.students.map(item => ({
      id: String(item.id || ''), displayName: String(item.displayName || item.username || '未命名学生'), username: String(item.username || ''),
    })) : [];
    const threshold = Number.isFinite(Number(input.threshold)) && Number(input.threshold) > 0 ? Number(input.threshold) : DEFAULT_THRESHOLD;
    const matrix = Array.isArray(input.matrix) ? input.matrix : [];
    const scoreRows = Array.isArray(input.scores) ? input.scores : [];

    const assessmentById = new Map(assessments.map(item => [item.id, item]));
    const objectiveById = new Map(objectives.map(item => [item.id, item]));
    const scoreByKey = new Map();
    for (const row of scoreRows) {
      const assessment = assessmentById.get(String(row.assessmentId));
      const value = Number(row.score);
      if (!assessment || !Number.isFinite(value)) continue;
      scoreByKey.set(String(row.assessmentId) + '|' + String(row.userId), Math.max(0, Math.min(value, assessment.maxScore)));
    }
    const weightsByObjective = new Map();
    for (const row of matrix) {
      const assessment = assessmentById.get(String(row.assessmentId));
      const objective = objectiveById.get(String(row.objectiveId));
      const weight = Number(row.weight);
      if (!assessment || !objective || !(weight > 0)) continue;
      if (!weightsByObjective.has(objective.id)) weightsByObjective.set(objective.id, []);
      weightsByObjective.get(objective.id).push({ assessmentId: assessment.id, weight });
    }

    const studentResults = students.map(student => {
      const perObjective = {};
      let scoredAssessments = 0;
      let expectedAssessments = 0;
      for (const assessment of assessments) {
        expectedAssessments++;
        if (scoreByKey.has(assessment.id + '|' + student.id)) scoredAssessments++;
      }
      // 完全没有成绩的学生不参与达成度统计，避免把“未录入”误算成 0 分；
      // 已有部分成绩时，缺失的考核点仍按 0 分计入。
      const hasAnyScore = scoredAssessments > 0;
      for (const objective of objectives) {
        const weights = weightsByObjective.get(objective.id) || [];
        let weighted = 0; let total = 0;
        for (const entry of weights) {
          const assessment = assessmentById.get(entry.assessmentId);
          const score = scoreByKey.get(entry.assessmentId + '|' + student.id);
          total += entry.weight;
          if (score !== undefined && assessment) weighted += entry.weight * (score / assessment.maxScore);
        }
        perObjective[objective.code] = hasAnyScore && total > 0 ? round(weighted / total) : null;
      }
      const weightedPairs = objectives
        .map(objective => ({ weight: objective.weight, value: perObjective[objective.code] }))
        .filter(item => item.value !== null && item.weight > 0);
      const totalWeight = weightedPairs.reduce((sum, item) => sum + item.weight, 0);
      const totalRate = weightedPairs.length
        ? round(weightedPairs.reduce((sum, item) => sum + item.weight * item.value, 0) / totalWeight)
        : null;
      return {
        id: student.id, displayName: student.displayName, username: student.username,
        objectives: perObjective, totalRate,
        scoredAssessments, expectedAssessments,
        incomplete: scoredAssessments < expectedAssessments,
      };
    });

    const objectiveResults = objectives.map(objective => {
      const values = studentResults.map(student => student.objectives[objective.code]).filter(value => value !== null);
      const attainment = values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
      return {
        id: objective.id, code: objective.code, description: objective.description, weight: objective.weight,
        attainment, studentsCounted: values.length,
        status: attainment === null ? 'no_data' : attainment >= threshold ? 'achieved' : attainment >= threshold - 0.1 ? 'close' : 'below',
      };
    });

    const assessmentResults = assessments.map(assessment => {
      const scores = students.map(student => scoreByKey.get(assessment.id + '|' + student.id)).filter(value => value !== undefined);
      const average = scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null;
      return {
        id: assessment.id, name: assessment.name, kind: assessment.kind, maxScore: assessment.maxScore,
        average: average === null ? null : round(average, 2),
        averageRate: average === null ? null : round(average / assessment.maxScore),
        scoredCount: scores.length,
      };
    });

    const weighted = objectiveResults.filter(item => item.attainment !== null);
    const weightSum = weighted.reduce((sum, item) => sum + item.weight, 0);
    const overall = weightSum > 0 ? round(weighted.reduce((sum, item) => sum + item.attainment * item.weight, 0) / weightSum) : null;
    const scoredStudents = studentResults.filter(student => student.scoredAssessments > 0).length;
    const completeStudents = studentResults.filter(student => student.scoredAssessments === student.expectedAssessments && student.expectedAssessments > 0).length;

    return {
      threshold,
      objectives: objectiveResults,
      assessments: assessmentResults,
      students: studentResults,
      summary: {
        studentCount: students.length,
        scoredStudents,
        completeStudents,
        overallAttainment: overall,
        achievedObjectives: objectiveResults.filter(item => item.status === 'achieved').length,
        totalObjectives: objectives.length,
        missingScores: studentResults.reduce((sum, student) => sum + (student.expectedAssessments - student.scoredAssessments), 0),
        hasData: scoredStudents > 0,
      },
    };
  }

  function label(value) { return value === null || value === undefined ? '—' : Math.round(value * 1000) / 10 + '%'; }
  function statusLabel(status) {
    return { achieved: '达成', close: '接近达成', below: '未达成', no_data: '暂无数据' }[status] || '暂无数据';
  }
  function suggestions(result) {
    const items = [];
    for (const objective of result.objectives) {
      if (objective.status === 'below') items.push(objective.code + ' 达成度偏低（' + label(objective.attainment) + '），建议分析对应考核点的失分原因并在后续教学中补强。');
      else if (objective.status === 'no_data') items.push(objective.code + ' 尚未录入可计算的成绩，建议补齐考核数据后再导出报告。');
    }
    if (result.summary.missingScores > 0) items.push('存在 ' + result.summary.missingScores + ' 条缺失成绩，报告按 0 分计入，可能低估达成度。');
    if (!items.length) items.push('各课程目标均达到设定的达成度阈值，可结合考核点平均得分率继续优化教学设计。');
    return items;
  }

  return { DEFAULT_THRESHOLD, build, label, statusLabel, suggestions };
});
