/** The whole topic as the console shows it. */
import type { Sql } from "../db.js";
import { moduleOrderGaps } from "../kits-catalog.js";
import { blockRows, blockViews } from "./blocks.js";
import { competencyRows } from "./graph.js";
import { moduleRows } from "./module-templates.js";
import { projectSummary, templateRows } from "./project-templates.js";
import { labEnvironment, topicOf, topicSummary } from "./topics.js";
import { warnIgnored } from "../ignored.js";

/** One topic as its page shows it: the summary, its competencies, blocks, modules, projects and lab environment. */
export async function topicView(sql: Sql, id: string) {
  const topic = await topicOf(sql, id);
  const competencies = await competencyRows(sql, id);
  const blocks = await blockViews(sql, await blockRows(sql, id));
  const modules = await moduleRows(sql, id);
  const projects = await templateRows(sql, id);
  const teaches = (b: (typeof blocks)[number]) => b.competencies.filter((c) => c.role === "teaches").map((c) => c.key);
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  const requires = new Map(competencies.map((c) => [c.key, c.requires]));
  const taughtBefore = new Set<string>();
  const moduleViews = modules.map((m) => {
    const inOrder = m.blocks.map((k) => ({ key: k, teaches: byKey.get(k) ? teaches(byKey.get(k)!) : [] }));
    const orderGaps = moduleOrderGaps(inOrder, requires, taughtBefore);
    for (const b of inOrder) for (const c of b.teaches) taughtBefore.add(c);
    return {
      id: m.id,
      key: m.key,
      title: m.title,
      goal: m.goal,
      blocks: m.blocks,
      finalTask: m.finalTask,
      position: m.position,
      orderGaps,
    };
  });
  return {
    ...topicSummary(topic),
    description: topic.description,
    sourcesOnly: topic.sourcesOnly,
    labEnvironment: topic.labEnvironmentId
      ? await labEnvironment(sql, topic.labEnvironmentId).catch(
          warnIgnored("kits.lab-environment", "a topic's lab environment can't be read: it shows none", null),
        )
      : null,
    plan: topic.plan,
    competencyList: competencies.map((c) => ({
      ...c,
      taughtBy: blocks.filter((b) => teaches(b).includes(c.key)).map((b) => b.key),
    })),
    blockList: blocks,
    modules: moduleViews,
    projects: projects.map(projectSummary),
  };
}
