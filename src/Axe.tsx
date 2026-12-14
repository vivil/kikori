import { CodeBlock, Container, Link, Table } from "@lily-ui/react";
import { Layout, keepTogether, placeOf } from "./App";
import { Compare } from "./Compare";
import { LINKS, type Content } from "./content";

/** The tools that kikori provides besides check_axe and the ones that run or only look: what it adds to axe-core. */
const ADDED = ["check_reflow", "check_text_spacing", "check_keyboard_focus", "check_link_purpose", "check_presentation", "check_interaction", "collect_evidence"];

/**
 * For people who look for a way to run axe-core through MCP: what axe-core covers on its own, how to run it with
 * kikori, what kikori adds, the measured comparison and what kikori does not do. kikori is not a Deque product,
 * and the page says so.
 */
export function Axe({ t }: { t: Content }) {
  const a = t.axe;
  const place = placeOf(t.locale, "axe");
  const rows = t.checks.rows.filter(([tool]) => ADDED.includes(tool));
  // How kikori stands to axe-core and to Deque Systems. A language can give these notes a heading of their own.
  const relation = (
    <>
      <li>
        {a.limits.deque} <Link href={LINKS.dequeMcp}>{a.limits.dequeLink}</Link>
      </li>
      <li>{a.limits.marks}</li>
    </>
  );
  return (
    <Layout t={t} place={place} current="axe">
      <main id="main">
        <section className="band page-top" aria-labelledby="axe-title">
          <Container width="xl">
            <h1 id="axe-title">{keepTogether(a.title, "axe-core")}</h1>
            <p className="lead">{a.lead}</p>
            <p className="measured">{a.independent}</p>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="axe-core-title">
          <Container width="xl" className="paragraphs">
            <h2 id="axe-core-title">{keepTogether(a.core.heading, "axe-core")}</h2>
            {a.core.body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </Container>
        </section>

        <section className="band" aria-labelledby="axe-run-title">
          <Container width="xl" className="split">
            <div>
              <h2 id="axe-run-title">{keepTogether(a.run.heading, "axe-core")}</h2>
              <p>{a.run.lead}</p>
              <CodeBlock code={t.hero.install} language="sh" copyable copyLabel={t.hero.copy} copiedLabel={t.hero.copied} />
              <p>{a.run.ask}</p>
              <blockquote className="prompt">
                <p>{a.run.prompt}</p>
              </blockquote>
            </div>
            <div>
              {a.run.notesLead ? <p>{a.run.notesLead}</p> : null}
              <ul className="notes">
                {a.run.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
                <li>{t.start.requires}</li>
                <li>{t.start.options}</li>
              </ul>
              <p className="more">
                <a href={`${place.home}start/`}>{a.run.more}</a>
              </p>
            </div>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="axe-adds-title">
          <Container width="xl">
            <h2 id="axe-adds-title">{keepTogether(a.adds.heading, "axe-core")}</h2>
            <p className="lead">{a.adds.lead}</p>
            <Table role="table" caption={<span className="visually-hidden">{a.adds.caption}</span>} className="tools">
              <thead role="rowgroup">
                <tr role="row">
                  {t.checks.columns.map((column) => (
                    <th key={column} scope="col" role="columnheader">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map(([tool, criteria, what]) => (
                  <tr key={tool} role="row">
                    <th scope="row" role="rowheader">
                      <code>{tool}</code>
                    </th>
                    <td role="cell">{criteria}</td>
                    <td role="cell">{what}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="prose__after">{a.adds.judgment}</p>
            <p className="more">
              <a href={`${place.home}how/`}>{a.adds.how}</a>
              {" "}
              <a href={`${place.home}tools/`}>{a.adds.tools}</a>
            </p>
          </Container>
        </section>

        <section className="band band--compare" aria-labelledby="axe-compare-title">
          <Container width="xl">
            <h2 id="axe-compare-title">{keepTogether(a.compare.heading, "axe-core")}</h2>
            <p className="lead">{t.rings.lead}</p>
            <Compare t={t} />
            <p className="logs-key" aria-hidden="true">
              <span className="logs-key__item logs-key__item--reported">{t.rings.key.reported}</span>
              <span className="logs-key__item logs-key__item--flagged">{t.rings.key.flagged}</span>
              <span className="logs-key__item logs-key__item--axe">{t.rings.key.axe}</span>
            </p>
            <p className="logs-more">
              {t.rings.measured} <a href={`${place.home}results/`}>{t.rings.more}</a>
            </p>
            {a.compare.note.map((paragraph) => (
              <p key={paragraph} className="logs-more">
                {paragraph}
              </p>
            ))}
          </Container>
        </section>

        <section className="band band--bark" aria-labelledby="axe-limits-title">
          <Container width="xl">
            <h2 id="axe-limits-title">{a.limits.heading}</h2>
            <ul className="notes notes--bark">
              {a.limits.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
              {a.limits.relation ? null : relation}
            </ul>
            {a.limits.relation ? (
              <>
                <h2 id="axe-relation-title" className="after-list">
                  {keepTogether(a.limits.relation, "axe-core")}
                </h2>
                <ul className="notes notes--bark" aria-labelledby="axe-relation-title">
                  {relation}
                </ul>
              </>
            ) : null}
          </Container>
        </section>
      </main>
    </Layout>
  );
}
