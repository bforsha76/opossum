# OPSM AI Industry Foundation

## Purpose

Provide every OPSM workspace with a useful starting foundation in residential and commercial millwork, custom woodworking, and wood furniture manufacturing. The Orchestrator can retrieve this shared material alongside the workspace's own Knowledge records and operational data.

This foundation is not a substitute for contract documents, approved shop procedures, manufacturer instructions, licensed standards, or professional review. The Orchestrator should identify which kind of source supports its response and surface missing project context.

## Current implementation

The initial curated library is in `src/lib/ai/industryFoundation.ts`.

- Entries are original summaries and workflow guidance.
- Each entry identifies its topic, applicability, related OPSM modules, tags, and references.
- `searchIndustryFoundation` provides bounded keyword retrieval.
- `GET /api/ai/industry-knowledge?workspaceId=<uuid>&q=<question>` returns matching shared entries to an authenticated workspace member.
- The Knowledge module shows the searchable foundation to users.
- The AI Command Center preview surfaces matching foundation topics. It remains a preview and does not call a live model or apply guidance to business records.
- Content is marked `initial-foundation`. Domain review is still required before describing entries as expert-approved.
- `src/lib/ai/industryFoundationScenarios.ts` contains 15 draft evaluation scenarios with expected behaviors and assumptions to avoid. They are not expert-approved benchmark answers yet.

## Knowledge source and record standards

Every future entry should include:

1. A plain-language title and concise summary.
2. Guidance stated as principles, with exact requirements deferred to the controlling source.
3. Applicability by work type, product type, region, or operating context when known.
4. Related OPSM modules and search terms.
5. Source publisher, source title, version or publication date, URL, and source type.
6. Usage rights and an owner for any restricted source.
7. Review status, reviewer, review date, and next review date.
8. Questions the Orchestrator should ask when a safe, useful answer depends on missing context.

Separate shared industry guidance from customer-specific procedures, rates, suppliers, preferences, and decisions. A shop's practice must not be presented as a universal industry rule.

## Source handling

- Prefer primary sources such as standards publishers, government research, manufacturer technical documents, and industry skills organizations.
- Do not copy standards or paid reference content into OPSM unless the license expressly permits the intended storage and retrieval use.
- Keep source links and bibliographic information with the summary.
- Recheck current editions when a standard or specification is referenced.
- If a source cannot be used in the product, record a permitted reference or link and have an expert author original guidance from lawful sources.

## Curriculum map

The initial foundation covers:

- Shop and product context across residential, commercial, custom, and furniture work.
- Project requirements, scope, approvals, and handoffs.
- Species, solid wood behavior, moisture, panels, and veneer.
- Estimating assumptions and traceable revisions.
- Engineering release and revision impact.
- Material requirements and supply planning.
- Production routing, one-off versus repeat work, and skills.
- Quality planning, cabinet performance context, and installation readiness.
- Job closeout and reviewed lessons for future work.

Next areas to add include finishing systems, hardware and fittings, shop drawing conventions, field measurement, packaging and delivery, rework analysis, labor observation, supplier lead-time behavior, and furniture-specific construction families.

## Review and release workflow

1. A product or industry owner proposes an entry and identifies its intended users and workflow decision.
2. A domain reviewer checks technical accuracy, boundaries, terminology, and source rights.
3. A second reviewer checks whether the guidance could be mistaken for a project-specific requirement or calculation.
4. The entry is published with a review date and source metadata.
5. User corrections and closeout observations enter a review queue. They do not update shared guidance automatically.
6. When an entry changes, affected evaluation scenarios are rerun and the change is recorded.

For information tied to standards, contracts, structural performance, or manufacturer-specific instructions, the Orchestrator should ask for the controlling document or direct the user to qualified review when the information is not available.

## Evaluation program

Create a scenario set before expanding retrieval or connecting a live model. Start with representative questions across residential cabinetry, commercial casework, architectural millwork, custom furniture, and mixed shops.

For each scenario, record:

- User question and available business context.
- Expected source categories and relevant Knowledge entries.
- Required clarifying questions.
- Acceptable answer points and unacceptable assumptions.
- Whether the task is a question, calculation, draft, or consequential action.
- Reviewer and review date.

Measure source relevance, factual correctness, correct use of applicability, missing-information handling, unsupported claims, response time, and user correction rate. The model should not receive credit for a polished answer that uses the wrong standard or fills a gap with an assumption.

## Operating cadence

- Review user feedback and candidate corrections monthly during the pilot.
- Check standards and manufacturer references on a published schedule and when a project flags a newer edition.
- Re-review high-impact entries at least annually or when their source changes.
- Keep a changelog of additions, edits, retirements, and the reason for each change.
- Track which entries are retrieved and whether users found them helpful.

## Initial source set

- USDA Forest Products Laboratory, *Wood Handbook: Wood as an Engineering Material*, including material properties and moisture behavior. [Research record](https://research.fs.usda.gov/treesearch/62243)
- Architectural Woodwork Institute standards. Use the current standard and scope referenced by the applicable project documents. [Standards library](https://awinet.org/standards/)
- Woodwork Career Alliance of North America, Woodwork Manufacturing Skill Standards. [Overview](https://woodworkcareer.org/skill-standards-overview/)
- Kitchen Cabinet Manufacturers Association, ANSI/KCMA A161.1. Confirm licensed access and current edition before using exact requirements. [KCMA standard page](https://kcma.org/sites/default/files/2024-08/KCMA%20A161.1%202022%20High%20Res.pdf)

