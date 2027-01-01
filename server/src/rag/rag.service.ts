import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { isMenuFiling } from '../chatbot/grievance-priority';
import { DatabaseService } from '../database/database.service';
import { discoverGroqApiKeys } from '../ai/groq-keys';
import {
  authorizeRecordAccess,
  hasPermission,
  type AuthenticatedPrincipal,
} from '../iam/iam.policy';
import {
  getDefaultLocationHierarchy,
  recordMatchesLocationScope,
} from '../iam/iam-locations';
import {
  addFact,
  assistantGreeting,
  buildAssistantSummary,
  emptyFacts,
  matchAssistantPage,
  type AssistantFacts,
} from './assistant-brief';
import { QueryRagDto, RagResponse, SourceReference } from './rag.dto';

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'of',
  'for',
  'and',
  'or',
  'in',
  'on',
  'is',
  'are',
  'was',
  'were',
  'be',
  'what',
  'how',
  'why',
  'when',
  'which',
  'who',
  'show',
  'me',
  'my',
  'please',
  'sir',
  'open',
  'go',
  'page',
  'pages',
  'take',
  'navigate',
  'move',
  'switch',
  'about',
  'from',
  'with',
  'this',
  'that',
  'these',
  'those',
  'any',
  'all',
  'can',
  'could',
  'would',
  'should',
  'give',
  'tell',
  'need',
  'want',
  'many',
  'much',
  'there',
  'their',
  'into',
  'over',
]);
const SHORT_CODES = new Set(['sp', 'mp', 'ro', 'si', 'ci', 'cm']);

const SYNONYMS: Record<string, string[]> = {
  sp: ['sp', 'superintendent of police', 'ఎస్పీ', 'పోలీస్', 'police'],
  mp: [
    'mp',
    'member of parliament',
    'ఎంపీ',
    'కృష్ణదేవరాయలు',
    'lavu',
    'devarayalu',
    'parliament',
  ],
  mla: ['mla', 'శాసనసభ్యులు', 'ఎమ్మెల్యే', 'గోపిరెడ్డి', 'మహమ్మద్'],
  ro: [
    'ro',
    'revenue officer',
    'water plant',
    'రివర్స్ ఆస్మాసిస్',
    'తాగునీరు',
    'drinking water',
  ],
  si: ['si', 'sub inspector', 'ఎస్ఐ', 'పోలీస్', 'police'],
  ci: ['ci', 'circle inspector', 'సిఐ', 'పోలీస్', 'police'],
  cm: ['cm', 'chief minister', 'ముఖ్యమంత్రి', 'సిఎం', 'చంద్రబాబు', 'జగన్'],
  cmrf: [
    'cmrf',
    'relief fund',
    'ముఖ్యమంత్రి సహాయనిధి',
    'medical assistance',
    'వైద్య సహాయం',
  ],
  ttd: [
    'ttd',
    'తిరుమల',
    'తిరుపతి',
    'దేవస్థానం',
    'దర్శనం',
    'recommendation letter',
  ],
  water: [
    'water',
    'drinking water',
    'నీరు',
    'నీటి',
    'తాగునీరు',
    'పైప్‌లైన్',
    'బోరు',
    'ట్యాంకర్',
    'డ్రింకింగ్',
  ],
  road: [
    'road',
    'roads',
    'రోడ్డు',
    'రోడ్లు',
    'రహదారి',
    'రహదారులు',
    'r&b',
    'r and b',
  ],
  roads: ['road', 'roads', 'రోడ్డు', 'రోడ్లు', 'రహదారి', 'రహదారులు', 'r&b'],
  hospital: [
    'hospital',
    'health',
    'ఆసుపత్రి',
    'వైద్యం',
    'వైద్యులు',
    'ఆరోగ్యం',
    'యశోద',
    'క్యాన్సర్',
  ],
  health: [
    'hospital',
    'health',
    'ఆసుపత్రి',
    'వైద్యం',
    'వైద్యులు',
    'ఆరోగ్యం',
    'యశోద',
    'క్యాన్సర్',
  ],
  cancer: ['cancer', 'క్యాన్సర్', 'యశోద', 'oncology', 'ఆంకాలజీ', 'hospital'],
  yashoda: ['yashoda', 'యశోద', 'hospital', 'క్యాన్సర్'],
  school: [
    'school',
    'education',
    'పాఠశాల',
    'బడి',
    'విద్యార్థి',
    'విద్య',
    'ఫీజు',
  ],
  education: [
    'school',
    'education',
    'పాఠశాల',
    'బడి',
    'విద్యార్థి',
    'విద్య',
    'ఫీజు',
  ],
  pension: ['pension', 'పెన్షన్', 'పింఛన్', 'వృద్ధాప్య'],
  theft: [
    'theft',
    'crime',
    'robbery',
    'దొంగతనం',
    'చోరీ',
    'దొంగలు',
    'బంగారం',
    'వెండి',
    'gold',
    'silver',
    'పోలీస్',
    'police',
  ],
  crime: [
    'theft',
    'crime',
    'robbery',
    'దొంగతనం',
    'చోరీ',
    'దొంగలు',
    'బంగారం',
    'వెండి',
    'gold',
    'silver',
    'పోలీస్',
    'police',
  ],
  gold: ['gold', 'బంగారం', 'నగలు'],
  silver: ['silver', 'వెండి'],
  farmer: [
    'farmer',
    'agriculture',
    'crop',
    'రైతు',
    'వ్యవసాయం',
    'పంట',
    'మిర్చి',
    'పత్తి',
  ],
  agriculture: [
    'farmer',
    'agriculture',
    'crop',
    'రైతు',
    'వ్యవసాయం',
    'పంట',
    'మిర్చి',
    'పత్తి',
  ],
  drainage: [
    'drainage',
    'మురుగు',
    'కాలువ',
    'డ్రైనేజీ',
    'చెత్త',
    'పారిశుధ్యం',
    'sanitation',
  ],
  sanitation: [
    'drainage',
    'మురుగు',
    'కాలువ',
    'డ్రైనేజీ',
    'చెత్త',
    'పారిశుధ్యం',
    'sanitation',
  ],
  power: [
    'power',
    'electricity',
    'current',
    'కరెంట్',
    'విద్యుత్',
    'ట్రాన్స్‌ఫార్మర్',
  ],
  electricity: [
    'power',
    'electricity',
    'current',
    'కరెంట్',
    'విద్యుత్',
    'ట్రాన్స్‌ఫార్మర్',
  ],
  current: [
    'power',
    'electricity',
    'current',
    'కరెంట్',
    'విద్యుత్',
    'ట్రాన్స్‌ఫార్మర్',
  ],
  bus: ['bus', 'rtc', 'apsrtc', 'బస్సు', 'ఆర్టీసీ', 'పల్లెవెలుగు'],
  dosa: ['dosa', 'tiffin', 'టిఫిన్', 'దోశ', 'హోటల్'],
  chirala: ['chirala', 'చీరాల', 'bus', 'పల్లెవెలుగు'],
  apuwj: ['apuwj', 'journalists', 'జర్నలిస్ట్', 'జర్నలిస్టులు', 'press club'],
  press: ['apuwj', 'journalists', 'జర్నలిస్ట్', 'జర్నలిస్టులు', 'press club'],
};

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);
  private readonly retrievalUrl: string;

  constructor(
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
  ) {
    const configured = (
      this.config.get<string>('RETRIEVAL_ENGINE_URL') ||
      process.env.RETRIEVAL_ENGINE_URL ||
      ''
    ).trim();
    this.retrievalUrl =
      configured ||
      (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:8000');
  }

  async checkPythonEngineHealth(): Promise<{
    available: boolean;
    data?: Record<string, unknown>;
  }> {
    if (!this.retrievalUrl) {
      return { available: false };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${this.retrievalUrl}/api/health`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        return { available: true, data };
      }
      return { available: false };
    } catch {
      return { available: false };
    }
  }

  async query(
    dto: QueryRagDto,
    principal?: AuthenticatedPrincipal,
  ): Promise<RagResponse> {
    // 1. If Python Retrieval Engine is active and not workspace-restricted, query it first
    const isRestrictedPrincipal =
      Boolean(principal) &&
      !principal!.isProtectedOwner &&
      !principal!.isSuperAdmin;
    const pythonHealth = isRestrictedPrincipal
      ? { available: false }
      : await this.checkPythonEngineHealth();
    if (pythonHealth.available) {
      try {
        const controller = new AbortController();
        const timeoutMs = 25000;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(`${this.retrievalUrl}/api/rag/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(dto),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const payload = (await res.json()) as {
            query_id?: string;
            answer: string;
            sources?: SourceReference[];
            has_context?: boolean;
          };
          if (payload.sources && payload.sources.length > 0) {
            const facts = await this.loadFacts(principal);
            return this.present(
              dto.question,
              payload.answer,
              payload.sources,
              facts,
              'python-rag',
              payload.query_id,
            );
          }
        }
      } catch (err) {
        this.logger.warn(`Python RAG query error: ${err}`);
      }
    }

    // 2. High-precision native constituency intelligence search (strictly IAM-filtered)
    return this.nativeConstituencyQuery(dto.question, principal);
  }

  async getDocuments(): Promise<Array<Record<string, unknown>>> {
    const pythonHealth = await this.checkPythonEngineHealth();
    if (pythonHealth.available) {
      try {
        const res = await fetch(`${this.retrievalUrl}/api/documents`);
        if (res.ok) {
          return (await res.json()) as Array<Record<string, unknown>>;
        }
      } catch {
        // Fall back
      }
    }
    return [
      {
        document_id: 'palnadu-constituency-db',
        document_name:
          'Palnadu Parliamentary Constituency Master Intelligence & News DB',
        original_filename: 'palnadu_master.db',
        chunk_count: 50,
        created_at: new Date().toISOString(),
      },
    ];
  }

  private extractSearchTokens(rawQuery: string): {
    cleanQuery: string;
    tokens: string[];
    expanded: string[];
    isShort: boolean;
  } {
    const cleanQuery = rawQuery.trim().toLowerCase();

    // Split into tokens, preserving small words (length >= 2, or Telugu >= 1)
    const rawTokens = cleanQuery
      .split(/[\s,.;:!?/\\(){}[\]"'`~@#$%^&*+=<>|]+/)
      .map((t) => t.trim())
      .filter((t) => {
        if (!t) return false;
        // Telugu Unicode block
        if (/[\u0C00-\u0C7F]/.test(t)) return true;
        // Keep alphanumeric tokens of length >= 2 (e.g. SP, MP, RO, SI, CI, CM)
        return t.length >= 2;
      });

    const meaningful = rawTokens.filter((token) => !STOP_WORDS.has(token));
    const tokens =
      meaningful.length > 0
        ? meaningful
        : rawTokens.length > 0
          ? rawTokens
          : [cleanQuery];
    const expandedSet = new Set<string>(tokens);

    for (const token of tokens) {
      if (SYNONYMS[token]) {
        for (const syn of SYNONYMS[token]) {
          expandedSet.add(syn.toLowerCase());
        }
      }
      for (const [key, synList] of Object.entries(SYNONYMS)) {
        if (
          token.length >= 3 &&
          (key.startsWith(token) || token.startsWith(key))
        ) {
          for (const syn of synList) expandedSet.add(syn.toLowerCase());
        }
      }
    }

    return {
      cleanQuery,
      tokens,
      expanded: Array.from(expandedSet),
      isShort: tokens.length <= 2,
    };
  }

  private isDocAuthorizedForPrincipal(
    collection: string,
    doc: Record<string, unknown>,
    principal?: AuthenticatedPrincipal,
  ): boolean {
    if (!principal) return true;
    if (collection === 'articles') {
      return hasPermission(principal, 'news.view');
    }
    const section = String(doc.section || '').trim();
    const sectionPermMap: Record<string, string> = {
      grievances: 'grievances.view',
      projects: 'projects.view',
      people: 'constituency.view',
      campaigns: 'campaigns.view',
      events: 'events.view',
      followups: 'events.view',
      schedules: 'schedule.view',
      visits: 'schedule.view',
    };
    const required = sectionPermMap[section];
    if (!required) return false;
    return authorizeRecordAccess(principal, doc, {
      permission: required,
      confidentialPermission:
        section === 'grievances' ? 'grievances.confidential' : undefined,
    }).allowed;
  }

  private async nativeConstituencyQuery(
    question: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<RagResponse> {
    const { cleanQuery, tokens, expanded, isShort } =
      this.extractSearchTokens(question);
    const page = matchAssistantPage(question);
    const candidateMap = new Map<
      string,
      { doc: Record<string, unknown>; collection: string; score: number }
    >();
    let facts: AssistantFacts | null = null;

    try {
      await this.db.ensureConnected();
      facts = await this.loadFacts(principal);

      // Step 1: Direct SQL ILIKE search across entire Neon documents table for exact small words and tokens
      const searchTerms = [
        ...(cleanQuery.length <= 24 ? [cleanQuery] : []),
        ...tokens.filter((term) => term.length >= 3 || SHORT_CODES.has(term)),
      ].slice(0, 5);
      for (const term of searchTerms) {
        const rows = await this.db.query<{
          doc_id: string;
          collection: string;
          doc: Record<string, unknown>;
        }>(
          `SELECT doc_id, collection, doc 
           FROM mediasphere.documents 
           WHERE collection IN ('articles', 'jv_records') 
             AND doc::text ILIKE $1 
           LIMIT 50`,
          [`%${term.replace(/[%_\\]/g, '')}%`],
        );
        for (const r of rows) {
          if (
            !this.isDocAuthorizedForPrincipal(r.collection, r.doc, principal)
          ) {
            continue;
          }
          const docId = String(
            r.doc_id || r.doc?.id || r.doc?._id || randomUUID(),
          );
          if (!candidateMap.has(docId)) {
            candidateMap.set(docId, {
              doc: r.doc,
              collection: r.collection,
              score: 35,
            });
          } else {
            const cur = candidateMap.get(docId)!;
            cur.score += 20;
          }
        }
      }

      if (page && page.sections.length) {
        const rows = await this.db.query<{
          doc_id: string;
          collection: string;
          doc: Record<string, unknown>;
        }>(
          `SELECT doc_id, collection, doc
           FROM mediasphere.documents
           WHERE collection = 'jv_records'
             AND doc->>'section' = ANY($1::text[])
           LIMIT 40`,
          [page.sections],
        );
        for (const row of rows) {
          if (
            !this.isDocAuthorizedForPrincipal(
              row.collection,
              row.doc,
              principal,
            )
          ) {
            continue;
          }
          this.remember(candidateMap, row.doc_id, row.collection, row.doc, 45);
        }
      }

      // Step 2: Recent articles and records, kept only when they contain a search term and pass IAM
      const needles = expanded.filter(
        (term) => term.length >= 3 || SHORT_CODES.has(term),
      );
      if (!principal || hasPermission(principal, 'news.view')) {
        const recentArticles = await this.db
          .articles()
          .find({})
          .limit(150)
          .toArray();
        for (const article of recentArticles) {
          if (!this.docHits(article, needles)) continue;
          this.remember(
            candidateMap,
            String(article.id || article._id || ''),
            'articles',
            article,
            0,
          );
        }
      }
      const recentRecords = await this.db
        .collection('jv_records')
        .find({})
        .limit(150)
        .toArray();
      for (const record of recentRecords) {
        if (!this.isDocAuthorizedForPrincipal('jv_records', record, principal))
          continue;
        if (!this.docHits(record, needles)) continue;
        this.remember(
          candidateMap,
          String(record.id || record._id || ''),
          'jv_records',
          record,
          0,
        );
      }

      // Step 2B: Authorized Office Data tables & non-deleted Source Documents
      if (!principal || hasPermission(principal, 'office_data.view')) {
        const allowConfidential =
          !principal || hasPermission(principal, 'office_data.confidential');
        const wsId = principal?.workspaceId || 'default';
        const hierarchy = getDefaultLocationHierarchy();
        const officeHits = await this.searchAuthorizedOfficeData({
          workspaceId: wsId,
          allowConfidential,
          terms: searchTerms.length ? searchTerms : needles.slice(0, 4),
          principal,
          hierarchy,
        });
        for (const item of officeHits) {
          this.remember(
            candidateMap,
            item.id,
            item.collection,
            item.doc,
            item.score,
          );
        }
      }
    } catch (err) {
      this.logger.warn(`Could not load records for native RAG: ${err}`);
    }

    // Step 3: Granular multi-factor field relevance scoring
    const scoredList: Array<{
      doc: Record<string, unknown>;
      collection: string;
      finalScore: number;
    }> = [];

    for (const [, item] of candidateMap.entries()) {
      const doc = item.doc;
      if (this.menuFiling(doc)) continue;

      const title = String(doc.title || doc.fullName || '').toLowerCase();
      const summary = String(doc.summary || doc.detail || '').toLowerCase();
      const content = String(
        doc.content ||
          doc.raw_content ||
          doc.actionToBeTaken ||
          doc.actionTaken ||
          '',
      ).toLowerCase();
      const place = String(
        doc.assembly_segment ||
          doc.assemblyConstituency ||
          doc.village ||
          doc.mandal ||
          doc.division ||
          '',
      ).toLowerCase();
      const category = String(
        doc.category ||
          doc.sub_category ||
          (Array.isArray(doc.categories) ? doc.categories.join(' ') : ''),
      ).toLowerCase();
      const officerOrDept = String(
        doc.assignedOfficer ||
          doc.followUpDepartment ||
          doc.referenceName ||
          doc.authority ||
          '',
      ).toLowerCase();
      const remarks = String(doc.progressRemarks || '').toLowerCase();

      let score = item.score;
      if (page?.sections.includes(String(doc.section || ''))) score += 40;

      // 1. Exact phrase match
      if (cleanQuery.length >= 2) {
        if (title.includes(cleanQuery)) score += 50;
        if (summary.includes(cleanQuery)) score += 30;
        if (place.includes(cleanQuery)) score += 25;
        if (category.includes(cleanQuery)) score += 25;
        if (officerOrDept.includes(cleanQuery)) score += 30;
        if (content.includes(cleanQuery)) score += 15;
      }

      // 2. Token matches (exact & sub-word prefix)
      for (const token of tokens) {
        // Title match
        if (title.includes(token)) {
          score += 35;
          // Exact word match for alphanumeric tokens
          if (/^[\w]+$/i.test(token)) {
            try {
              const regex = new RegExp(`\\b${token}\\b`, 'i');
              if (regex.test(title)) score += 20;
            } catch {
              // Fallback
            }
          }
        }
        // Location / Assembly match
        if (place.includes(token)) score += 25;
        // Category match
        if (category.includes(token)) score += 25;
        // Officer / Department match
        if (officerOrDept.includes(token)) score += 30;
        // Summary match
        if (summary.includes(token)) score += 20;
        // Remarks / Content match
        if (remarks.includes(token)) score += 20;
        if (content.includes(token)) score += 10;
      }

      // 3. Synonym / Expanded terms match
      for (const syn of expanded) {
        if (!tokens.includes(syn)) {
          if (title.includes(syn)) score += 20;
          if (summary.includes(syn) || content.includes(syn)) score += 12;
          if (place.includes(syn) || category.includes(syn)) score += 15;
        }
      }

      if (score > 0) {
        scoredList.push({
          doc,
          collection: item.collection,
          finalScore: score,
        });
      }
    }

    // Sort by highest score first
    scoredList.sort((a, b) => b.finalScore - a.finalScore);

    const topCandidates = scoredList.slice(0, 8);
    const sources: SourceReference[] = [];

    topCandidates.forEach((item, idx) => {
      const doc = item.doc;
      const isArt = item.collection === 'articles';
      const name = isArt
        ? String(doc.title || 'Constituency News Article')
        : `${String(doc.title || doc.fullName || 'Constituency Record')} (${String(doc.status || 'Active')})`;

      let excerpt = '';
      if (isArt) {
        excerpt = String(doc.summary || doc.content || doc.snippet || '').slice(
          0,
          650,
        );
      } else {
        excerpt = [
          `Record: ${String(doc.title || doc.fullName || '')}`,
          doc.status ? `Status: ${doc.status}` : '',
          doc.followUpDepartment ? `Department: ${doc.followUpDepartment}` : '',
          [doc.village, doc.mandal, doc.assemblyConstituency]
            .filter(Boolean)
            .join(', ')
            ? `Location: ${[doc.village, doc.mandal, doc.assemblyConstituency].filter(Boolean).join(', ')}`
            : '',
          doc.detail ? `Details: ${doc.detail}` : '',
          doc.actionToBeTaken || doc.actionTaken
            ? `Action: ${doc.actionToBeTaken || doc.actionTaken}`
            : '',
          doc.progressRemarks ? `Remarks: ${doc.progressRemarks}` : '',
        ]
          .filter(Boolean)
          .join('. ');
      }

      const matchRatio = Math.min(
        0.99,
        Math.max(0.6, 0.5 + (item.finalScore / 180) * 0.49),
      );

      sources.push({
        document_id: String(
          doc.id || doc._id || doc.doc_id || randomBytes(4).toString('hex'),
        ),
        document_name: name,
        chunk_id: `chunk_${idx + 1}`,
        chunk_index: idx + 1,
        score: matchRatio,
        content: excerpt,
      });
    });

    const answer = await this.generateLlmAnswer(question, sources, isShort);
    return this.present(question, answer, sources, facts, 'native-rag');
  }

  private present(
    question: string,
    answer: string,
    sources: SourceReference[],
    facts: AssistantFacts | null,
    engine: RagResponse['engine'],
    queryId?: string,
  ): RagResponse {
    const navigation = matchAssistantPage(question);
    return {
      query_id: queryId || randomUUID(),
      greeting: assistantGreeting(),
      summary: buildAssistantSummary(question, sources, facts, navigation),
      answer,
      navigation: navigation
        ? {
            path: navigation.path,
            label: navigation.label,
            auto: navigation.auto,
          }
        : null,
      sources,
      has_context: sources.length > 0,
      engine,
    };
  }

  private async loadFacts(
    principal?: AuthenticatedPrincipal,
  ): Promise<AssistantFacts | null> {
    try {
      const facts = emptyFacts();
      if (!principal) {
        const rows = await this.db.query<{
          collection: string;
          section: string;
          status: string;
          count: number;
        }>(
          `SELECT collection,
                  COALESCE(doc->>'section', '') AS section,
                  COALESCE(doc->>'status', '') AS status,
                  count(*)::int AS count
           FROM mediasphere.documents
           WHERE collection IN ('articles', 'jv_records')
           GROUP BY 1, 2, 3`,
        );
        for (const row of rows)
          addFact(
            facts,
            row.collection,
            row.section,
            row.status,
            Number(row.count) || 0,
          );
        return facts;
      }

      if (hasPermission(principal, 'news.view')) {
        const artRows = await this.db.query<{ status: string; count: number }>(
          `SELECT COALESCE(doc->>'status', '') AS status, count(*)::int AS count
           FROM mediasphere.documents
           WHERE collection = 'articles'
           GROUP BY 1`,
        );
        for (const row of artRows) {
          addFact(facts, 'articles', '', row.status, Number(row.count) || 0);
        }
      }

      const recRows = await this.db.collection('jv_records').find({}).toArray();
      for (const rec of recRows) {
        if (!this.isDocAuthorizedForPrincipal('jv_records', rec, principal)) {
          continue;
        }
        addFact(
          facts,
          'jv_records',
          String(rec.section || ''),
          String(rec.status || ''),
          1,
        );
      }
      return facts;
    } catch (err) {
      this.logger.warn(`Could not load assistant counts: ${err}`);
      return null;
    }
  }

  private remember(
    candidateMap: Map<
      string,
      { doc: Record<string, unknown>; collection: string; score: number }
    >,
    docId: string,
    collection: string,
    doc: Record<string, unknown>,
    score: number,
  ): void {
    const id = docId || String(doc.id || doc._id || randomUUID());
    const current = candidateMap.get(id);
    if (!current) candidateMap.set(id, { doc, collection, score });
    else current.score += score;
  }

  private menuFiling(doc: Record<string, unknown>): boolean {
    return isMenuFiling({
      title: String(doc.title || ''),
      fullName: String(doc.fullName || ''),
      srNumber: String(doc.srNumber || ''),
    });
  }

  private docHits(doc: object, needles: string[]): boolean {
    if (!needles.length) return false;
    const blob = JSON.stringify(doc).toLowerCase();
    return needles.some((needle) => blob.includes(needle));
  }

  private async searchAuthorizedOfficeData(params: {
    workspaceId: string;
    allowConfidential: boolean;
    terms: string[];
    principal?: AuthenticatedPrincipal;
    hierarchy: ReturnType<typeof getDefaultLocationHierarchy>;
  }): Promise<
    Array<{
      id: string;
      collection: string;
      doc: Record<string, unknown>;
      score: number;
    }>
  > {
    if (typeof this.db.query !== 'function') return [];
    const results: Array<{
      id: string;
      collection: string;
      doc: Record<string, unknown>;
      score: number;
    }> = [];
    const confClause = params.allowConfidential
      ? ''
      : 'AND COALESCE(is_confidential, false) = false';
    const geoAllowed = (row: Record<string, unknown>) => {
      if (!params.principal || params.principal.locationScope.mode === 'workspace') {
        return true;
      }
      return recordMatchesLocationScope(
        params.principal.locationScope,
        {
          assemblyConstituency: row.assembly_constituency,
          mandal: row.mandal_or_municipality,
          village: row.village_or_gp,
        },
        params.hierarchy,
      );
    };

    const likePattern =
      params.terms.length > 0
        ? `%${params.terms[0].replace(/[%_\\]/g, '')}%`
        : '%';

    const queries: Array<{
      collection: string;
      sql: string;
      map: (r: Record<string, unknown>) => Record<string, unknown>;
    }> = [
      {
        collection: 'office_data_documents',
        sql: `SELECT id, title, document_category, target_section, target_category,
                     classification_status, location_assignment_status,
                     issuing_department, issuing_authority,
                     assembly_constituency, mandal_or_municipality, village_or_gp,
                     document_summary, extracted_text, verification_status, original_filename
              FROM mediasphere.office_data_source_documents
              WHERE workspace_id = $1 AND COALESCE(is_deleted, false) = false AND is_archived = false
                AND COALESCE(verification_status, 'pending_verification') <> 'rejected'
                ${confClause}
                AND (title ILIKE $2 OR COALESCE(document_summary,'') ILIKE $2 OR COALESCE(extracted_text,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
              ORDER BY CASE WHEN verification_status = 'verified' THEN 0 WHEN classification_status = 'categorized' THEN 1 ELSE 2 END, uploaded_at DESC LIMIT 20`,
        map: (r) => ({
          id: r.id,
          title: r.title,
          status: r.verification_status || 'uploaded',
          classificationStatus: r.classification_status || 'categorized',
          targetSection: r.target_section || 'official_documents',
          targetCategory: r.target_category || r.document_category || '',
          followUpDepartment: r.issuing_department || r.issuing_authority || '',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          locationAssignmentStatus: r.location_assignment_status || 'assigned',
          category: r.target_category || r.document_category || r.target_section || 'official_documents',
          detail: [
            r.classification_status && r.classification_status !== 'categorized'
              ? `[Unconfirmed / ${r.classification_status}]`
              : '',
            r.document_summary || String(r.extracted_text || '').slice(0, 500),
          ]
            .filter(Boolean)
            .join(' '),
          content: r.extracted_text || '',
        }),
      },
      {
        collection: 'office_data_projects',
        sql: `SELECT id, project_name, category, responsible_department, executing_agency,
                     assembly_constituency, mandal_or_municipality, village_or_gp,
                     sanctioned_amount_inr, expenditure_inr, project_status, project_description, verification_status
              FROM mediasphere.office_data_development_projects
              WHERE workspace_id = $1 AND is_archived = false ${confClause}
                AND (project_name ILIKE $2 OR COALESCE(project_description,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
              ORDER BY updated_at DESC LIMIT 15`,
        map: (r) => ({
          id: r.id,
          title: r.project_name,
          status: r.project_status || r.verification_status || 'ongoing',
          followUpDepartment: r.responsible_department || r.executing_agency || '',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          category: r.category || 'development_project',
          detail: [
            r.project_description || '',
            r.sanctioned_amount_inr != null ? `Sanctioned: INR ${r.sanctioned_amount_inr}` : '',
            r.expenditure_inr != null ? `Expenditure: INR ${r.expenditure_inr}` : '',
          ].filter(Boolean).join(' | '),
        }),
      },
      {
        collection: 'office_data_welfare',
        sql: `SELECT id, scheme_name, category, responsible_department, financial_year,
                     assembly_constituency, mandal_or_municipality, village_or_gp,
                     aggregate_beneficiary_count, sanctioned_amount_inr, disbursed_amount_inr, verification_status
              FROM mediasphere.office_data_welfare_financials
              WHERE workspace_id = $1 AND is_archived = false ${confClause}
                AND (scheme_name ILIKE $2 OR COALESCE(responsible_department,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
              ORDER BY updated_at DESC LIMIT 15`,
        map: (r) => ({
          id: r.id,
          title: `${String(r.scheme_name || 'Welfare Scheme')} (${String(r.financial_year || '')})`,
          status: r.verification_status || 'active',
          followUpDepartment: r.responsible_department || '',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          category: r.category || 'welfare_financial',
          detail: [
            r.aggregate_beneficiary_count != null ? `Beneficiaries: ${r.aggregate_beneficiary_count}` : '',
            r.sanctioned_amount_inr != null ? `Sanctioned: INR ${r.sanctioned_amount_inr}` : '',
            r.disbursed_amount_inr != null ? `Disbursed: INR ${r.disbursed_amount_inr}` : '',
          ].filter(Boolean).join(' | '),
        }),
      },
      {
        collection: 'office_data_people',
        sql: `SELECT id, full_name, official_designation, department, category,
                     assembly_constituency, mandal_or_municipality, village_or_gp, remarks, verification_status
              FROM mediasphere.office_data_people_directory
              WHERE workspace_id = $1 AND is_archived = false ${confClause}
                AND (full_name ILIKE $2 OR COALESCE(official_designation,'') ILIKE $2 OR COALESCE(department,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
              ORDER BY updated_at DESC LIMIT 15`,
        map: (r) => ({
          id: r.id,
          title: `${String(r.full_name || '')}${r.official_designation ? ` — ${String(r.official_designation)}` : ''}`,
          status: r.verification_status || 'active',
          followUpDepartment: r.department || '',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          category: r.category || 'representatives_officials',
          detail: String(r.remarks || ''),
        }),
      },
      {
        collection: 'office_data_activities',
        sql: `SELECT id, programme_title, category, department, responsible_officer,
                     assembly_constituency, mandal_or_municipality, village_or_gp,
                     decisions, documented_commitments, required_action, activity_status, verification_status
              FROM mediasphere.office_data_activities
              WHERE workspace_id = $1 AND is_archived = false ${confClause}
                AND (programme_title ILIKE $2 OR COALESCE(decisions,'') ILIKE $2 OR COALESCE(documented_commitments,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
              ORDER BY updated_at DESC LIMIT 15`,
        map: (r) => ({
          id: r.id,
          title: r.programme_title,
          status: r.activity_status || r.verification_status || 'active',
          followUpDepartment: r.department || '',
          assignedOfficer: r.responsible_officer || '',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          category: r.category || 'mp_activities',
          detail: [r.decisions, r.documented_commitments, r.required_action]
            .filter(Boolean)
            .join(' | '),
        }),
      },
      {
        collection: 'office_data_locations',
        sql: `SELECT id, category, assembly_constituency, mandal_or_municipality, village_or_gp,
                     population_count, aggregate_elector_count, facility_name, facility_type, remarks, verification_status
              FROM mediasphere.office_data_location_profiles
              WHERE workspace_id = $1 AND is_archived = false ${confClause}
                AND (COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2 OR COALESCE(facility_name,'') ILIKE $2)
              ORDER BY updated_at DESC LIMIT 15`,
        map: (r) => ({
          id: r.id,
          title: [r.village_or_gp, r.mandal_or_municipality, r.assembly_constituency]
            .filter(Boolean)
            .join(', ') || String(r.facility_name || 'Location Profile'),
          status: r.verification_status || 'active',
          assemblyConstituency: r.assembly_constituency || '',
          mandal: r.mandal_or_municipality || '',
          village: r.village_or_gp || '',
          category: r.category || 'constituency_location',
          detail: [
            r.population_count != null ? `Population: ${r.population_count}` : '',
            r.aggregate_elector_count != null ? `Electors: ${r.aggregate_elector_count}` : '',
            r.facility_name ? `Facility: ${r.facility_name} (${r.facility_type || ''})` : '',
            r.remarks || '',
          ].filter(Boolean).join(' | '),
        }),
      },
    ];

    for (const q of queries) {
      const rows = await this.db
        .query<Record<string, unknown>>(q.sql, [params.workspaceId, likePattern])
        .catch(() => []);
      for (const row of rows) {
        if (
          !params.allowConfidential &&
          (row.is_confidential === true || row.confidentiality === 'confidential')
        ) {
          continue;
        }
        if (row.is_deleted === true || row.is_archived === true) continue;
        if (!geoAllowed(row)) continue;
        results.push({
          id: `od_${String(row.id)}`,
          collection: q.collection,
          doc: q.map(row),
          score: 30,
        });
      }
    }
    return results;
  }

  private async generateLlmAnswer(
    question: string,
    sources: SourceReference[],
    isShort: boolean,
  ): Promise<string> {
    const keys = discoverGroqApiKeys(process.env);
    if (!keys.length || !sources.length) {
      if (!sources.length) {
        return (
          `No specific constituency records or news articles found matching "${question}".\n\n` +
          `Tip: Try searching for key terms like "SP", "police", "CMRF", "water", "roads", "Chilakaluripet", ` +
          `or specific mandals and department names.`
        );
      }
      return (
        `Found ${sources.length} matching constituency records for "${question}":\n\n` +
        sources
          .map(
            (s, i) =>
              `${i + 1}. **${s.document_name}** (${(s.score * 100).toFixed(0)}% match):\n${s.content.slice(0, 200)}...`,
          )
          .join('\n\n')
      );
    }

    const contextText = sources
      .map(
        (s, i) =>
          `[Source ${i + 1}: ${s.document_name} | Match Relevance: ${(s.score * 100).toFixed(1)}%]\n${s.content}`,
      )
      .join('\n\n');

    let promptDirective = '';
    if (isShort) {
      promptDirective =
        `The user entered a specific topic/keyword query: "${question}".\n` +
        `Provide an executive briefing tailored for Sri. Lavu Sri Krishna Devarayalu Sir (MP Narasaraopet).\n` +
        `Summarize all verified occurrences, departments, ongoing actions, key personnel, and statuses found in the retrieved sources for "${question}".`;
    } else {
      promptDirective =
        `Answer the MP's question thoroughly and factually based strictly on the retrieved constituency context below.\n` +
        `Question: ${question}`;
    }

    const prompt =
      `You are the dedicated AI Intelligence Assistant for Sri. Lavu Sri Krishna Devarayalu (Member of Parliament, Narasaraopet / Palnadu).\n\n` +
      `${promptDirective}\n\n` +
      `Retrieved Verified Context:\n${contextText}\n\n` +
      `Guidelines:\n` +
      `- Answer only from the retrieved records. Do not invent names, counts, places, or dates.\n` +
      `- Start with the facts the question asks for: status, place, department, and what is pending or completed.\n` +
      `- Use short bullet points. Quote the record title when you use it.\n` +
      `- If the records do not answer part of the question, say that part is not in the saved records.\n` +
      `- Do not add a greeting. The greeting is shown separately.\n` +
      `- Tone: executive, professional, and respectful.`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${keys[0]}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
            temperature: 0.15,
            max_tokens: 650,
            messages: [{ role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        },
      );
      clearTimeout(timer);
      if (res.ok) {
        const body = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = body.choices?.[0]?.message?.content;
        if (text) return text.trim();
      }
    } catch (err) {
      this.logger.warn(`Groq completion error in RAG service: ${err}`);
    }

    return (
      `Verified intelligence for "${question}" (${sources.length} sources matched):\n\n` +
      sources
        .map((s) => `• **${s.document_name}**: ${s.content.slice(0, 180)}...`)
        .join('\n')
    );
  }
}
