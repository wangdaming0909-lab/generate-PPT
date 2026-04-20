"use client";

import { ChangeEvent, FormEvent, useState } from "react";
import { modelOptionGroups } from "../lib/ai/models";
import type {
  GenerateRequest,
  GenerateResponse,
  GenerationLogEntry,
  TeachingSelection,
  UploadLessonPlanResponse,
} from "../lib/types";

const subjectOptions = ["语文", "数学", "英语", "物理", "化学", "生物", "历史", "地理", "政治"] as const;
const gradeOptions = ["高中一年级", "高中二年级", "高中三年级"] as const;
const lessonHourOptions = ["第1课时", "第2课时", "第3课时", "专题复习课", "单元复习课"] as const;
const lessonTypeOptions = ["新授课", "习题课", "复习课", "讲评课", "实验课", "专题课"] as const;
const languageOptions = ["zh-CN", "en-US"] as const;

const textbookOptions = {
  语文: ["人教版", "统编版"],
  数学: ["人教A版", "人教B版", "北师大版"],
  英语: ["人教版", "外研版", "译林版"],
  物理: ["人教版", "鲁科版"],
  化学: ["人教版", "鲁科版", "苏教版"],
  生物: ["人教版", "苏教版"],
  历史: ["人教版", "统编版"],
  地理: ["人教版", "湘教版"],
  政治: ["人教版", "统编版"],
} as const;

const chapterOptions = {
  语文: ["劝学", "师说", "赤壁赋", "荷塘月色", "林黛玉进贾府"],
  数学: ["集合与常用逻辑用语", "函数的概念与性质", "导数及其应用", "数列", "圆锥曲线"],
  英语: ["阅读理解训练", "写作表达", "定语从句", "非谓语动词", "人与社会主题语篇"],
  物理: ["运动的描述", "牛顿运动定律", "曲线运动", "电场与电势", "电磁感应"],
  化学: ["化学反应与热能", "物质的量", "离子反应", "氧化还原反应", "有机化合物基础"],
  生物: ["细胞的结构与功能", "酶与ATP", "光合作用", "遗传的分子基础", "生态系统"],
  历史: ["中华文明的起源与早期国家", "秦汉统一多民族国家", "近代中国的变局", "新民主主义革命", "改革开放"],
  地理: ["地球的运动", "大气的受热过程", "水循环", "人口与城市", "区域可持续发展"],
  政治: ["价值与价值观", "经济高质量发展", "国家治理", "文化传承与创新", "法治中国"],
} as const;

type SubjectOption = keyof typeof textbookOptions;

const defaultSelection: TeachingSelection = {
  subject: "化学",
  gradeStage: "高中一年级",
  textbookVersion: "人教版",
  chapter: "化学反应与热能",
  lessonType: "新授课",
  lessonHours: "第1课时",
  language: "zh-CN",
  pageRange: { min: 8, max: 12 },
  pageTypeDistribution: {
    lecture: 4,
    example: 2,
    practice: 2,
    summary: 1,
  },
};

const defaultPlanText = `课题：化学反应与热能
教学目标：1. 认识放热反应和吸热反应。2. 能结合生活现象解释能量变化。
教学流程：
一、导入：展示自热米饭和冷敷袋，引导学生思考温度为什么会变化。
二、新授：比较放热反应与吸热反应的特点。
三、例题：分析生活情境中的能量变化。
四、练习：判断常见变化属于放热还是吸热。
五、总结：回顾核心概念与判断方法。`;

export default function HomePage() {
  const [selection, setSelection] = useState<TeachingSelection>(defaultSelection);
  const [models, setModels] = useState({
    outlinesModel: "qwen-plus-2025-07-28",
    contentModel: "qwen-plus-2025-07-28",
    actionsModel: "qwen-plus-2025-07-28",
    imageProvider: "pexels",
  });
  const [generateActions, setGenerateActions] = useState(false);
  const [generateImages, setGenerateImages] = useState(true);
  const [manualLessonPlanText, setManualLessonPlanText] = useState(defaultPlanText);
  const [uploadResult, setUploadResult] = useState<UploadLessonPlanResponse | null>(null);
  const [response, setResponse] = useState<GenerateResponse | null>(null);
  const [logs, setLogs] = useState<GenerationLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const updateSelection = <K extends keyof TeachingSelection>(key: K, value: TeachingSelection[K]) => {
    setSelection((current) => ({ ...current, [key]: value }));
  };

  const handleSubjectChange = (subject: SubjectOption) => {
    setSelection((current) => ({
      ...current,
      subject,
      textbookVersion: textbookOptions[subject]?.[0] ?? "人教版",
      chapter: chapterOptions[subject]?.[0] ?? "课程章节",
    }));
  };

  const updateDistribution = (key: keyof TeachingSelection["pageTypeDistribution"], value: number) => {
    setSelection((current) => ({
      ...current,
      pageTypeDistribution: {
        ...current.pageTypeDistribution,
        [key]: Number.isFinite(value) ? value : 0,
      },
    }));
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setBusy(true);
    setError(null);

    try {
      const result = await fetch("/api/upload/lesson-plan", {
        method: "POST",
        body: formData,
      });
      const data = (await result.json()) as UploadLessonPlanResponse & { error?: string };
      if (!result.ok) {
        throw new Error(data.error ?? "上传失败");
      }
      setUploadResult(data);
      setManualLessonPlanText(data.extractedText);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "上传失败");
    } finally {
      setBusy(false);
    }
  };

  const runGeneration = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResponse(null);
    setLogs([]);

    const requestBody: GenerateRequest = {
      selection,
      lessonPlanText: manualLessonPlanText,
      fileId: uploadResult?.fileId,
      generateActions,
      generateImages,
      generationConfig: {
        outlinesModel: models.outlinesModel,
        contentModel: models.contentModel,
        actionsModel: models.actionsModel,
        imageProvider: models.imageProvider,
        lessonFlowMode: "auto",
        layoutProfile: "default",
      },
    };

    try {
      const result = await fetch("/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      const data = (await result.json()) as GenerateResponse & { error?: string };
      if (!result.ok) {
        throw new Error(data.error ?? "生成失败");
      }
      setResponse(data);
      setLogs(data.logs ?? []);
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : "生成失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page-shell">
      <section className="hero">
        <h1>AI 课件 PPT 生成</h1>
        <p>回到更直接的旧用法：上传或粘贴教案，选模型，直接生成 PPT、scene.json 和日志。</p>
      </section>

      <div className="workspace">
        <section className="panel">
          <div className="panel-inner">
            <div className="section-title">
              <h2>生成设置</h2>
              <span>只保留核心参数，减少额外流程干扰</span>
            </div>

            <form onSubmit={runGeneration}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="subject">学科</label>
                  <select
                    id="subject"
                    value={selection.subject}
                    onChange={(event) => handleSubjectChange(event.target.value as SubjectOption)}
                  >
                    {subjectOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="gradeStage">学段/年级</label>
                  <select
                    id="gradeStage"
                    value={selection.gradeStage}
                    onChange={(event) => updateSelection("gradeStage", event.target.value)}
                  >
                    {gradeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="textbookVersion">教材版本</label>
                  <select
                    id="textbookVersion"
                    value={selection.textbookVersion}
                    onChange={(event) => updateSelection("textbookVersion", event.target.value)}
                  >
                    {(textbookOptions[selection.subject as SubjectOption] ?? ["人教版"]).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="chapter">章节/知识点</label>
                  <select id="chapter" value={selection.chapter} onChange={(event) => updateSelection("chapter", event.target.value)}>
                    {(chapterOptions[selection.subject as SubjectOption] ?? ["课程章节"]).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="lessonHours">课时</label>
                  <select
                    id="lessonHours"
                    value={selection.lessonHours}
                    onChange={(event) => updateSelection("lessonHours", event.target.value)}
                  >
                    {lessonHourOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="lessonType">课型</label>
                  <select
                    id="lessonType"
                    value={selection.lessonType}
                    onChange={(event) => updateSelection("lessonType", event.target.value)}
                  >
                    {lessonTypeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="language">语言</label>
                  <select id="language" value={selection.language} onChange={(event) => updateSelection("language", event.target.value)}>
                    {languageOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="lesson-file">上传教案</label>
                  <input id="lesson-file" type="file" accept=".html,.htm,.pdf,.docx" onChange={handleFileUpload} />
                </div>

                <div className="field">
                  <label htmlFor="pageMin">页数下限</label>
                  <input
                    id="pageMin"
                    type="number"
                    value={selection.pageRange.min}
                    onChange={(event) =>
                      updateSelection("pageRange", {
                        ...selection.pageRange,
                        min: Number(event.target.value),
                      })
                    }
                  />
                </div>

                <div className="field">
                  <label htmlFor="pageMax">页数上限</label>
                  <input
                    id="pageMax"
                    type="number"
                    value={selection.pageRange.max}
                    onChange={(event) =>
                      updateSelection("pageRange", {
                        ...selection.pageRange,
                        max: Number(event.target.value),
                      })
                    }
                  />
                </div>

                <div className="field">
                  <label htmlFor="lectureCount">讲解页</label>
                  <input
                    id="lectureCount"
                    type="number"
                    value={selection.pageTypeDistribution.lecture}
                    onChange={(event) => updateDistribution("lecture", Number(event.target.value))}
                  />
                </div>

                <div className="field">
                  <label htmlFor="exampleCount">例题页</label>
                  <input
                    id="exampleCount"
                    type="number"
                    value={selection.pageTypeDistribution.example}
                    onChange={(event) => updateDistribution("example", Number(event.target.value))}
                  />
                </div>

                <div className="field">
                  <label htmlFor="practiceCount">练习页</label>
                  <input
                    id="practiceCount"
                    type="number"
                    value={selection.pageTypeDistribution.practice}
                    onChange={(event) => updateDistribution("practice", Number(event.target.value))}
                  />
                </div>

                <div className="field">
                  <label htmlFor="summaryCount">总结页</label>
                  <input
                    id="summaryCount"
                    type="number"
                    value={selection.pageTypeDistribution.summary}
                    onChange={(event) => updateDistribution("summary", Number(event.target.value))}
                  />
                </div>

                <div className="field">
                  <label htmlFor="outlinesModel">大纲模型</label>
                  <select
                    id="outlinesModel"
                    value={models.outlinesModel}
                    onChange={(event) => setModels((current) => ({ ...current, outlinesModel: event.target.value }))}
                  >
                    {modelOptionGroups.map((group) => (
                      <optgroup key={`outlines-${group.label}`} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="contentModel">内容模型</label>
                  <select
                    id="contentModel"
                    value={models.contentModel}
                    onChange={(event) => setModels((current) => ({ ...current, contentModel: event.target.value }))}
                  >
                    {modelOptionGroups.map((group) => (
                      <optgroup key={`content-${group.label}`} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="actionsModel">动作模型</label>
                  <select
                    id="actionsModel"
                    value={models.actionsModel}
                    onChange={(event) => setModels((current) => ({ ...current, actionsModel: event.target.value }))}
                  >
                    {modelOptionGroups.map((group) => (
                      <optgroup key={`actions-${group.label}`} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="imageProvider">图片来源</label>
                  <select
                    id="imageProvider"
                    value={models.imageProvider}
                    onChange={(event) => setModels((current) => ({ ...current, imageProvider: event.target.value }))}
                  >
                    <option value="pexels">Pexels 真实图片</option>
                  </select>
                </div>

                <div className="field full">
                  <label htmlFor="lesson-plan-text">教案文本</label>
                  <textarea
                    id="lesson-plan-text"
                    value={manualLessonPlanText}
                    onChange={(event) => setManualLessonPlanText(event.target.value)}
                  />
                </div>
              </div>

              <div className="button-row">
                <button className="btn btn-secondary" type="button" onClick={() => setGenerateActions((current) => !current)}>
                  {generateActions ? "已启用讲解动作" : "当前跳过讲解动作"}
                </button>
                <button className="btn btn-secondary" type="button" onClick={() => setGenerateImages((current) => !current)}>
                  {generateImages ? "已启用自动配图" : "当前跳过自动配图"}
                </button>
                <button className="btn btn-primary" disabled={busy} type="submit">
                  {busy ? "生成中..." : "生成课件"}
                </button>
              </div>
            </form>
          </div>
        </section>

        <aside className="stack">
          <section className="panel">
            <div className="panel-inner">
              <div className="section-title">
                <h2>运行状态</h2>
                <span>生成完成后直接返回 scene 和 PPT 下载地址</span>
              </div>

              {error ? (
                <div className="status-banner status-error">{error}</div>
              ) : (
                <div className="status-banner">
                  {response
                    ? `任务 ${response.taskId} 已完成，共生成 ${response.sceneDocument.scenes.length} 页。`
                    : "提交生成任务后，这里会显示状态和下载入口。"}
                </div>
              )}

              <div className="chip-row" style={{ marginTop: 16 }}>
                {uploadResult ? <span className="chip">已上传：{uploadResult.fileName}</span> : null}
                {response?.artifactUrls.pptx ? <span className="chip">PPT 已生成</span> : null}
                <span className="chip">{generateImages ? "自动配图：开" : "自动配图：关"}</span>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-inner">
              <div className="section-title">
                <h2>阶段日志</h2>
                <span>解析、大纲、内容、导出</span>
              </div>
              <div className="log-list">
                {logs.length ? (
                  logs.map((log, index) => (
                    <div className="log-item" key={`${log.timestamp}-${log.stage}-${log.level}-${index}`}>
                      <strong>
                        [{log.level}] {log.stage}
                      </strong>
                      <div>{log.message}</div>
                      <small>{new Date(log.timestamp).toLocaleString("zh-CN")}</small>
                    </div>
                  ))
                ) : (
                  <div className="log-item">暂时还没有日志。</div>
                )}
              </div>
            </div>
          </section>
        </aside>
      </div>

      <div className="workspace">
        <section className="panel">
          <div className="panel-inner">
            <div className="section-title">
              <h2>结果下载</h2>
              <span>保留最常用的导出结果</span>
            </div>
            <div className="artifact-list">
              {response ? (
                <>
                  <div className="artifact-item">
                    <strong>产物</strong>
                    <small>
                      <a href={response.artifactUrls.scene}>scene.json</a> | <a href={response.artifactUrls.outlines}>outlines.json</a> |{" "}
                      <a href={response.artifactUrls.pptx}>result.pptx</a> | <a href={response.artifactUrls.logs}>logs.ndjson</a>
                    </small>
                  </div>

                  {response.conflicts.length ? (
                    <div className="conflict-list">
                      {response.conflicts.map((conflict) => (
                        <div className="conflict-item" key={`${conflict.field}-${conflict.resolvedValue}`}>
                          <strong>{conflict.field}</strong>
                          <div>
                            教案：{conflict.lessonPlanValue} | 选择：{conflict.selectionValue} | 采用：{conflict.resolvedValue}
                          </div>
                          <small>{conflict.reason}</small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="artifact-item">本次未发现教案与配置冲突。</div>
                  )}
                </>
              ) : (
                <div className="artifact-item">生成完成后，这里会显示下载入口。</div>
              )}
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-inner">
            <div className="section-title">
              <h2>Scene JSON</h2>
              <span>保留页面元素明细，方便继续排查</span>
            </div>
            <div className="json-box">{response ? JSON.stringify(response.sceneDocument, null, 2) : "等待生成结果..."}</div>
          </div>
        </section>
      </div>
    </main>
  );
}
