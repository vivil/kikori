import { CodeBlock, Container, Link, Table, Tabs } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import { LINKS, type Content } from "./content";

/** Sets command-line options such as --states as code, kept on one line, so that a line never breaks after their dashes. */
export function withOptions(text: string) {
  return text.split(/(--[a-z][a-z-]*)/).map((part, index) => (index % 2 === 1 ? <code key={index} className="nowrap">{part}</code> : part));
}

/** How kikori works: what it does on the page, and how the agent's judgment comes in. */
export function How({ t }: { t: Content }) {
  return (
    <Layout t={t} place={placeOf(t.locale, "how")} current="how">
      <main id="main">
        <section className="band page-top" aria-labelledby="how-page-title">
          <Container width="xl">
            <h1 id="how-page-title">{t.pages.how.title}</h1>
            <p className="lead">{t.pages.how.lead}</p>
          </Container>
        </section>

        <section className="band" aria-labelledby="beyond-title">
          <Container width="xl">
            <h2 id="beyond-title">{t.beyond.heading}</h2>
            {t.beyond.intro ? <p className="lead">{t.beyond.intro}</p> : null}
            <ul className="grain">
              {t.beyond.items.map((item) => (
                <li key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ul>
          </Container>
        </section>

        <section className="band band--bark" aria-labelledby="how-title">
          <Container width="xl">
            <h2 id="how-title">{t.how.heading}</h2>
            <p className="lead">{t.how.lead}</p>
            <ol className="steps">
              {t.how.steps.map((step) => (
                <li key={step.title}>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
            <p className="caution">{t.how.status}</p>
          </Container>
        </section>
      </main>
    </Layout>
  );
}

/** The tools kikori provides, with the success criteria each one covers. */
export function Tools({ t }: { t: Content }) {
  return (
    <Layout t={t} place={placeOf(t.locale, "tools")} current="tools">
      <main id="main">
        <section className="band page-top" aria-labelledby="checks-title">
          <Container width="xl">
            <h1 id="checks-title">{t.checks.heading}</h1>
            <p className="lead">{t.checks.lead}</p>
          </Container>
        </section>

        <section className="band band--sap band--tight" aria-label={t.checks.caption}>
          <Container width="xl">
            <Table role="table" caption={<span className="visually-hidden">{t.checks.caption}</span>} className="tools">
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
                {t.checks.rows.map(([tool, criteria, what]) => (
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
            <p className="logs-more">
              {t.rings.axe.text} <a href="../axe/">{t.rings.axe.link}</a>
            </p>
            {t.checks.experimental ? (
              <div className="experimental">
                <h2>{t.checks.experimental.heading}</h2>
                <p>{withOptions(t.checks.experimental.lead)}</p>
                <ul className="notes">
                  {t.checks.experimental.items.map((item) => (
                    <li key={item.name}>
                      {item.label} (<code>{item.name}</code>)
                    </li>
                  ))}
                </ul>
                <p>{t.checks.experimental.example.lead}</p>
                <CodeBlock code={t.checks.experimental.example.code} language="sh" copyable copyLabel={t.hero.copy} copiedLabel={t.hero.copied} />
                <p>{withOptions(t.checks.experimental.after)}</p>
              </div>
            ) : null}
          </Container>
        </section>
      </main>
    </Layout>
  );
}

/** How to add kikori to an agent, and the package for Android devices. */
export function Start({ t }: { t: Content }) {
  return (
    <Layout t={t} place={placeOf(t.locale, "start")} current="start">
      <main id="main">
        <section className="band page-top" aria-labelledby="start-title">
          <Container width="xl">
            <h1 id="start-title">{t.start.heading}</h1>
            <p className="lead">{t.start.lead}</p>
          </Container>
        </section>

        <section className="band band--sap band--tight" aria-label={t.start.tabsLabel ?? t.start.heading}>
          <Container width="xl" className="start">
            <div>
              {t.start.next ? <p>{t.start.next}</p> : null}
              <p>
                {t.start.options} <Link href={LINKS.options(t.locale)}>{t.start.optionsLink}</Link>
              </p>
            </div>
            <Tabs
              label={t.start.tabsLabel ?? t.start.heading}
              defaultValue={t.start.tabs[0]!.id}
              items={t.start.tabs.map((tab) => ({
                id: tab.id,
                label: tab.label,
                content: (
                  <div className="start__panel">
                    <p>{tab.body}</p>
                    <CodeBlock code={tab.code} language={tab.language} copyable copyLabel={tab.copy ?? t.hero.copy} copiedLabel={t.hero.copied} />
                  </div>
                ),
              }))}
            />
          </Container>
        </section>

        <section className="band" aria-labelledby="mobile-title">
          <Container width="xl" className="mobile">
            <h2 id="mobile-title">{t.mobile.heading}</h2>
            <p>{t.mobile.body}</p>
            <p>
              <Link href={LINKS.mobile(t.locale)}>{t.mobile.link}</Link>
            </p>
          </Container>
        </section>
      </main>
    </Layout>
  );
}
