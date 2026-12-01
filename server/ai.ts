import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Complaint, PhotoAnalysisResult, Zone } from '../src/types.ts';

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function analyzeWastePhotoWithGemini(
  base64Data: string,
  mimeType: string,
  userNote?: string
): Promise<PhotoAnalysisResult> {
  const ai = getGenAIClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text:
            `You are a municipal solid waste inspection AI for WasteWise. Analyze this citizen waste photo` +
            (userNote ? ` (citizen note: "${userNote}")` : '') +
            `. Classify the waste type, severity, estimated mass in kg, overflow risk score (0-100), recommended collection vehicle type, and provide a concise 1-2 sentence municipal triage summary.`,
        },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          wasteCategory: {
            type: Type.STRING,
            description:
              'One of: Overflowing Bin, Illegal Dumping, Hazardous / E-Waste, Organic / Market Waste, Construction Debris',
          },
          severity: {
            type: Type.STRING,
            description: 'One of: Critical, High, Medium, Low',
          },
          estimatedVolumeKg: {
            type: Type.INTEGER,
            description: 'Estimated weight in kilograms (10 to 2000).',
          },
          overflowRiskScore: {
            type: Type.INTEGER,
            description: 'Urgency score from 10 to 99.',
          },
          aiSummary: {
            type: Type.STRING,
            description: 'Concise 1-2 sentence field inspection summary.',
          },
          recommendedTruckType: {
            type: Type.STRING,
            description: 'One of: Compactor, Organic Tipper, Hazmat Unit, Grab Loader',
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Classification confidence between 0.5 and 0.99.',
          },
        },
        required: [
          'wasteCategory',
          'severity',
          'estimatedVolumeKg',
          'overflowRiskScore',
          'aiSummary',
          'recommendedTruckType',
          'confidence',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as PhotoAnalysisResult;
  return parsed;
}

export async function generateZoneRationalesWithGemini(
  zones: Zone[],
  complaints: Complaint[]
): Promise<Record<string, string> | null> {
  const ai = getGenAIClient();
  if (!ai) {
    return null;
  }

  const zoneDigest = zones.map((z) => {
    const active = complaints.filter((c) => c.zoneId === z.id && c.status !== 'Collected');
    return {
      id: z.id,
      name: z.name,
      landUse: z.landUse,
      priorityScore: z.priorityScore,
      predictedOverflowHours: z.predictedOverflowHours,
      ambientTempC: z.ambientTempC,
      activeComplaints: active.length,
      totalComplaintKg: active.reduce((s, c) => s + c.estimatedVolumeKg, 0),
      categories: active.map((c) => c.category),
    };
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Given these municipal waste zone telemetry snapshots, produce a crisp 1-sentence operational rationale for why each zone has its collection priority ranking. Input: ${JSON.stringify(zoneDigest)}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            zoneId: { type: Type.STRING },
            rationale: { type: Type.STRING },
          },
          required: ['zoneId', 'rationale'],
        },
      },
    },
  });

  const list = JSON.parse((response.text ?? '[]').trim()) as Array<{
    zoneId: string;
    rationale: string;
  }>;
  const map: Record<string, string> = {};
  for (const item of list) {
    if (item.zoneId && item.rationale) {
      map[item.zoneId] = item.rationale;
    }
  }
  return map;
}
