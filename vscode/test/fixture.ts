const F = '```';

/**
 * Markdown with every kind of block. `@@` becomes `@12;`, where 12 is the 1-based number of its own line.
 * Comparing the line number on a rendered element with the `@12;` inside it verifies the mapping.
 */
const TEMPLATE = `# title @@

para @@
second line @@

<!-- @var local: file variable -->

after var line @@ {{local}}

$$
a = b

c = d
$$

after math @@ and $x^2$

:::shake
x
y
:::

after shake @@

{{multi}}

after multi @@

- item @@
- item @@
  - nested @@
- [ ] task @@
- [x] task @@

1. loose @@

   inner @@

2. loose @@

> quote @@
> more @@
>
> > nested quote @@

> [!NOTE]
> alert @@
>
> - alert item @@

| h @@ | i |
|---|---|
| a @@ | 1 |
| b @@ | 2 |

${F}ts
const a = '@@';
const b = '@@';

const c = '@@';
${F}

${F}mermaid
graph TD; A-->B;
${F}

after mermaid @@

${F}plantuml
@startuml
A -> B: hi
@enduml
${F}

after plantuml @@

![pic](img/my%20pic.png)

同じ

> 同じ

同じ

**「太字」**の行 @@

<div>html @@</div>

---

    indented @@

setext @@
========

:rocket: emoji @@

## end @@`;

export const fixture = TEMPLATE.split('\n')
  .map((line, i) => line.replaceAll('@@', `@${i + 1};`))
  .join('\n');

export const fixtureVariables = { multi: 'v1\n\nv2\n\nv3' };
