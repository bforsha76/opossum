export type IndustryKnowledgeSource = {
  title: string;
  publisher: string;
  url: string;
  sourceType: "public-reference" | "industry-standard" | "industry-training";
  note?: string;
};

export type IndustryKnowledgeEntry = {
  id: string;
  title: string;
  category: string;
  summary: string;
  guidance: string[];
  appliesTo: string[];
  modules: string[];
  tags: string[];
  sources: IndustryKnowledgeSource[];
  status: "initial-foundation";
};

const USDA_WOOD_HANDBOOK: IndustryKnowledgeSource = {
  title: "Wood Handbook: Wood as an Engineering Material",
  publisher: "USDA Forest Products Laboratory",
  url: "https://research.fs.usda.gov/treesearch/62243",
  sourceType: "public-reference",
  note: "Use the relevant chapter and edition for technical details.",
};

const AWI_STANDARDS: IndustryKnowledgeSource = {
  title: "Architectural Woodwork Institute Standards",
  publisher: "Architectural Woodwork Institute",
  url: "https://awinet.org/standards/",
  sourceType: "industry-standard",
  note: "Select the current standard whose scope matches the product and contract. Confirm usage rights before reproducing standard text.",
};

const WCA_SKILLS: IndustryKnowledgeSource = {
  title: "Woodwork Manufacturing Skill Standards",
  publisher: "Woodwork Career Alliance of North America",
  url: "https://woodworkcareer.org/skill-standards-overview/",
  sourceType: "industry-training",
};

export const INDUSTRY_FOUNDATION: readonly IndustryKnowledgeEntry[] = [
  {
    id: "industry-work-types",
    title: "Recognize the shop and product context",
    category: "Industry fundamentals",
    summary:
      "Classify the work before applying a workflow. Custom furniture, residential cabinetry, commercial casework, architectural millwork, and mixed shops can share techniques while differing in specifications, approvals, production volume, and installation responsibilities.",
    guidance: [
      "Ask what is being made, who specified it, where it will be used, and whether the work is one-off, repeated, or part of a larger construction project.",
      "Treat the customer contract, approved drawings, product requirements, and shop procedures as distinct sources of direction.",
      "If a classification would change the applicable standard or workflow, ask for the missing context instead of assuming.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Market", "Estimates", "Projects", "Engineering"],
    tags: ["shop type", "product type", "scope", "context"],
    sources: [AWI_STANDARDS, WCA_SKILLS],
    status: "initial-foundation",
  },
  {
    id: "industry-project-requirements",
    title: "Establish project requirements before planning work",
    category: "Project workflow",
    summary:
      "A reliable job plan begins with a clear scope, dimensions, material and finish choices, quantities, site conditions, due dates, and approval responsibilities. Missing requirements should remain visible as open questions.",
    guidance: [
      "Record what is included and excluded, along with assumptions and unresolved details.",
      "Link requirements to their source, such as a customer request, contract document, approved drawing, or shop decision.",
      "Carry approved information forward into estimating, engineering, purchasing, production, installation, and closeout.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Market", "Estimates", "Projects", "Engineering", "Supply Chain", "Maker"],
    tags: ["scope", "requirements", "handoff", "project lifecycle"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "wood-material-properties",
    title: "Consider species and material properties together",
    category: "Materials",
    summary:
      "Wood species selection can involve appearance, density, machinability, dimensional stability, durability, availability, and cost. The best choice depends on the product, environment, finish, and customer specification.",
    guidance: [
      "Do not treat a species name alone as a complete material specification. Grade, cut, moisture condition, dimensions, and intended use can matter.",
      "Keep appearance goals separate from performance requirements, then check whether the selected material meets both.",
      "Use supplier or technical data for product-specific properties and record approved substitutions.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Estimates", "Engineering", "Supply Chain", "Maker"],
    tags: ["lumber", "species", "material selection", "performance"],
    sources: [USDA_WOOD_HANDBOOK],
    status: "initial-foundation",
  },
  {
    id: "wood-moisture-movement",
    title: "Account for moisture and dimensional movement",
    category: "Materials",
    summary:
      "Wood exchanges moisture with the surrounding air. Moisture conditions affect dimensions and other physical properties, so material condition and the environment matter to design, fabrication, storage, and installation.",
    guidance: [
      "Capture measured moisture content and relevant shop or site conditions when they affect a decision.",
      "Do not infer a suitable moisture target without the product, location, and project requirements.",
      "When movement risk is relevant, bring the material and environmental assumptions into engineering review.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Engineering", "Supply Chain", "Maker", "Projects"],
    tags: ["moisture", "movement", "stability", "environment"],
    sources: [USDA_WOOD_HANDBOOK],
    status: "initial-foundation",
  },
  {
    id: "wood-based-panels-and-veneer",
    title: "Specify panel products and veneer by intended use",
    category: "Materials",
    summary:
      "Panel substrates and veneers vary in construction and performance. A useful specification identifies the product and application requirements instead of relying on a broad label such as plywood or MDF.",
    guidance: [
      "Record substrate type, thickness, face or veneer requirements, edge treatment, finish, and exposure conditions where applicable.",
      "Check the governing project documents and manufacturer data for performance requirements.",
      "For visible veneer work, document grain direction, sequence, matching expectations, and how selections will be approved.",
    ],
    appliesTo: ["Residential cabinetry", "Commercial casework", "Architectural millwork", "Furniture manufacturing"],
    modules: ["Estimates", "Engineering", "Supply Chain", "Maker"],
    tags: ["panels", "plywood", "MDF", "veneer", "substrate"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "estimating-structure",
    title: "Make estimate assumptions visible",
    category: "Estimating",
    summary:
      "A useful estimate separates scope, quantities, materials, labor, outside services, overhead assumptions, schedule considerations, and commercial terms so reviewers can understand what drives the price.",
    guidance: [
      "Link line items to the scope or drawing revision they price.",
      "Show allowances, exclusions, waste assumptions, and unresolved inputs explicitly.",
      "Use shop-approved rates and formulas for calculations, then retain the assumptions used with the estimate revision.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Market", "Estimates", "Projects", "Finance"],
    tags: ["estimate", "quote", "labor", "cost", "margin", "assumptions"],
    sources: [],
    status: "initial-foundation",
  },
  {
    id: "engineering-release",
    title: "Release engineering information by revision",
    category: "Engineering",
    summary:
      "Production and purchasing should be able to identify which drawings, specifications, and material requirements are approved for use. Changes after release need an impact review.",
    guidance: [
      "Record revision identity, approval state, approver, and release date.",
      "Connect released drawings and specifications to the material requirements and work they govern.",
      "When a revision changes, identify affected estimates, purchases, reservations, work orders, and installation plans before updating them.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Engineering", "Projects", "Supply Chain", "Maker"],
    tags: ["drawing", "revision", "release", "change order", "approval"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "architectural-woodwork-specifications",
    title: "Read architectural woodwork requirements in their project context",
    category: "Commercial millwork",
    summary:
      "Commercial architectural woodwork is often governed by a combination of contract documents, drawings, schedules, product specifications, and referenced standards. The applicable requirements depend on the product and project scope.",
    guidance: [
      "Identify the specified products, locations, finish, performance level, submittals, and installation responsibilities in the project documents.",
      "Use the current AWI standard that matches the scope when the contract references AWI requirements.",
      "Record conflicts or missing specifications for project review instead of treating a general standard as a complete project specification.",
    ],
    appliesTo: ["Commercial casework", "Architectural millwork", "Commercial interiors"],
    modules: ["Market", "Estimates", "Engineering", "Projects", "Maker"],
    tags: ["architectural woodworking", "commercial", "specification", "submittal", "grade"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "custom-furniture-design-to-build",
    title: "Carry furniture design intent into build requirements",
    category: "Custom furniture",
    summary:
      "Custom furniture work connects design intent with dimensions, structure, material selection, joinery, finish, hardware, delivery conditions, and the customer’s expectations for appearance and use.",
    guidance: [
      "Capture functional requirements and appearance choices separately so each can be confirmed.",
      "Document material movement, assembly, access, and serviceability considerations during design review.",
      "Use approved drawings, samples, and recorded customer decisions as production references.",
    ],
    appliesTo: ["Custom furniture", "Residential", "Hospitality and commercial furniture"],
    modules: ["Market", "Estimates", "Engineering", "Maker", "Projects"],
    tags: ["furniture", "design intent", "joinery", "finish", "customer approval"],
    sources: [USDA_WOOD_HANDBOOK, WCA_SKILLS],
    status: "initial-foundation",
  },
  {
    id: "material-requirements",
    title: "Turn approved design information into material requirements",
    category: "Supply Chain",
    summary:
      "Material planning connects approved product details and quantities to stock, reservations, purchase needs, lead times, and production timing.",
    guidance: [
      "Preserve the relationship between a requirement and the project or released design that created it.",
      "Distinguish on-hand, reserved, ordered, and still-needed quantities.",
      "Route substitutions through the applicable technical and customer approval process before changing released requirements.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Engineering", "Supply Chain", "Maker", "Projects"],
    tags: ["bill of materials", "BOM", "inventory", "purchase", "lead time"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "production-routing",
    title: "Plan production as a sequence of operations and handoffs",
    category: "Manufacturing",
    summary:
      "A production plan describes the work sequence, work centers, dependencies, assignments, inspection points, and information each person needs to complete the next operation.",
    guidance: [
      "Build routing from the approved product design and the shop's actual equipment and methods.",
      "Represent dependencies and blockers so schedule changes can be traced to their causes.",
      "Use observed shop skill standards to describe training and task readiness, while leaving assignments to the shop's approved process.",
    ],
    appliesTo: ["Commercial casework", "Architectural millwork", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Maker", "People", "Projects", "Knowledge"],
    tags: ["routing", "work order", "operations", "capacity", "skills"],
    sources: [WCA_SKILLS],
    status: "initial-foundation",
  },
  {
    id: "one-off-and-repeat-production",
    title: "Plan one-off and repeat work with different assumptions",
    category: "Manufacturing",
    summary:
      "A one-off custom job and a repeated product run may use similar tools, but setup effort, batching, material yield, inspection, and scheduling assumptions can differ.",
    guidance: [
      "Identify whether the work is a prototype, one-off order, repeat order, or production batch.",
      "Keep setup labor, run labor, yield assumptions, and batch quantities distinguishable in estimates and production records.",
      "Use prior actuals only when product, process, material, equipment, and conditions are comparable.",
    ],
    appliesTo: ["Commercial casework", "Architectural millwork", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Estimates", "Maker", "People", "Finance", "Knowledge"],
    tags: ["batch", "one-off", "setup", "production volume", "yield"],
    sources: [WCA_SKILLS],
    status: "initial-foundation",
  },
  {
    id: "quality-planning",
    title: "Define quality checks against the actual requirement",
    category: "Quality",
    summary:
      "Quality checks should be tied to the contract, approved drawings, product requirements, manufacturer instructions, and the shop's documented procedures. General examples do not replace project-specific criteria.",
    guidance: [
      "State the characteristic to check, when it is checked, who records it, and what happens when it does not meet the requirement.",
      "Keep aesthetic review criteria distinct from structural or performance requirements.",
      "For standards-based work, confirm the current standard, scope, grade or performance level, and contract applicability.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Engineering", "Maker", "Projects", "Knowledge"],
    tags: ["quality", "inspection", "acceptance", "tolerance", "standard"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "cabinet-performance",
    title: "Separate cabinet performance standards from design choices",
    category: "Residential cabinetry",
    summary:
      "KCMA A161.1 is a performance and construction standard for kitchen and vanity cabinets. It evaluates performance; it does not prescribe cabinet design or materials.",
    guidance: [
      "Check whether a project calls for the standard or a certification program before describing a cabinet as compliant or certified.",
      "Keep design choices and material selection linked to the project specification and manufacturer documentation.",
      "Use the current authorized standard text for exact requirements and test details.",
    ],
    appliesTo: ["Residential kitchen cabinets", "Residential vanity cabinets"],
    modules: ["Market", "Estimates", "Engineering", "Maker"],
    tags: ["KCMA", "A161.1", "cabinet", "performance", "certification"],
    sources: [
      {
        title: "ANSI/KCMA A161.1-2022 Performance and Construction Standard",
        publisher: "Kitchen Cabinet Manufacturers Association",
        url: "https://kcma.org/sites/default/files/2024-08/KCMA%20A161.1%202022%20High%20Res.pdf",
        sourceType: "industry-standard",
        note: "Copyrighted standard. Consult authorized text for exact requirements.",
      },
    ],
    status: "initial-foundation",
  },
  {
    id: "installation-readiness",
    title: "Confirm site readiness and installation responsibilities",
    category: "Installation",
    summary:
      "Installation planning depends on site dimensions and conditions, access, sequencing, product instructions, coordination responsibilities, and the project documents.",
    guidance: [
      "Record what the shop must verify and what the customer, contractor, or other trade must provide.",
      "Compare field conditions with approved drawings before fabrication or installation when the workflow calls for that check.",
      "Use the applicable product and installation requirements for the actual work rather than general assumptions.",
    ],
    appliesTo: ["Residential", "Commercial", "Architectural millwork", "Custom woodworking"],
    modules: ["Projects", "Engineering", "Maker", "People"],
    tags: ["site measure", "installation", "coordination", "handoff"],
    sources: [AWI_STANDARDS],
    status: "initial-foundation",
  },
  {
    id: "closeout-learning",
    title: "Use closeout to improve future work",
    category: "Closeout and learning",
    summary:
      "Closeout can capture final costs, schedule results, rework, material yield, customer feedback, unresolved items, and lessons that may improve later estimates and procedures.",
    guidance: [
      "Separate measured actuals from estimates and recollections.",
      "Link each lesson to the job, product type, process, and conditions where it applies.",
      "Review a lesson before promoting it into shared shop guidance or an estimating assumption.",
    ],
    appliesTo: ["Residential", "Commercial", "Custom woodworking", "Furniture manufacturing"],
    modules: ["Projects", "Finance", "Knowledge", "Estimates", "Maker"],
    tags: ["closeout", "actual cost", "lessons learned", "continuous improvement"],
    sources: [],
    status: "initial-foundation",
  },
];

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

export function searchIndustryFoundation(
  query: string,
  options: { limit?: number; category?: string } = {}
): IndustryKnowledgeEntry[] {
  const terms = [...new Set(tokenize(query))];
  const limit = Math.max(1, Math.min(options.limit ?? 6, 30));

  const candidates = INDUSTRY_FOUNDATION.filter(
    (entry) => !options.category || entry.category === options.category
  ).map((entry) => {
    const title = tokenize(entry.title);
    const tags = tokenize(entry.tags.join(" "));
    const category = tokenize(entry.category);
    const searchable = tokenize(
      [entry.summary, ...entry.guidance, ...entry.appliesTo, ...entry.modules].join(" ")
    );
    const score = terms.reduce((total, term) => {
      if (title.includes(term)) return total + 5;
      if (tags.includes(term)) return total + 4;
      if (category.includes(term)) return total + 3;
      if (searchable.includes(term)) return total + 1;
      return total;
    }, 0);

    return { entry, score };
  });

  return candidates
    .filter(({ score }) => terms.length === 0 || score > 0)
    .sort((left, right) => right.score - left.score || left.entry.title.localeCompare(right.entry.title))
    .slice(0, limit)
    .map(({ entry }) => entry);
}
