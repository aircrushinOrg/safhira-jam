import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Send, ArrowLeft, CheckCircle, XCircle, Square, Shield, Heart, AlertTriangle, Sparkles, Flame, Dice6 } from 'lucide-react';
import { DeepseekApi } from '@/services/deepseekApi';
import { useToast } from '@/hooks/use-toast';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
}

interface ConversationData {
  scenarioId: string;
  npcName: string;
  npcSprite: string;
  setting: string;
}

interface Evaluation {
  success: boolean;
  score: number | null;
  feedback: string;
  summary: string;
}

interface AIConversationSceneProps {
  conversationData: ConversationData;
  onBack: () => void;
}

export const AIConversationScene: React.FC<AIConversationSceneProps> = ({ 
  conversationData, 
  onBack 
}) => {
  const [apiKey, setApiKey] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [userInput, setUserInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [conversationEnded, setConversationEnded] = useState(false);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [api, setApi] = useState<DeepseekApi | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const { toast } = useToast();
  
  // Gamified overlays state
  const prevScoresRef = useRef<{ trust: number; rapport: number; risk: number }>({ trust: 0, rapport: 0, risk: 0 });
  const [gains, setGains] = useState<Array<{ id: string; label: string; delta: number }>>([]);
  const [combo, setCombo] = useState(0);
  const lastComboAtRef = useRef<number>(0);
  const [currentScores, setCurrentScores] = useState<{ trust: number; rapport: number; risk: number }>({ trust: 0, rapport: 0, risk: 0 });
  const [isAnalyzingScores, setIsAnalyzingScores] = useState(false);
  const lastAnalyzedUserMessageIdRef = useRef<string | null>(null);
  const analysisTimeoutRef = useRef<number | null>(null);

  // Lightweight WebAudio synth for SFX
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playSfx = (type: 'send' | 'tokenStart' | 'tokenEnd' | 'success' | 'error') => {
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      const ctx = audioCtxRef.current!;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      let freq = 440;
      if (type === 'send') freq = 520;
      if (type === 'tokenStart') freq = 660;
      if (type === 'tokenEnd') freq = 400;
      if (type === 'success') freq = 740;
      if (type === 'error') freq = 220;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);
    } catch (error) {
      // Ignore audio errors - they're not critical
      console.debug('Audio playback failed:', error);
    }
  };

  // Fallback keyword-based scoring (same as before)
  const calculateFallbackScores = useCallback(() => {
    const trustKeywords = ['consent', 'boundary', 'boundaries', 'protection', 'condom', 'sti', 'testing', 'safe', 'comfort', 'birth control'];
    const userTexts = messages.filter(m => m.role === 'user').map(m => m.content.toLowerCase()).join(' ');
    const trustHits = trustKeywords.reduce((acc, k) => acc + (userTexts.includes(k) ? 1 : 0), 0);
    const trust = Math.min(100, Math.round((trustHits / Math.max(4, trustKeywords.length)) * 100));

    const rapportKeywords = ['thank', 'appreciate', 'understand', 'comfortable', 'respect', 'listen', 'care', 'feel', 'glad'];
    const allTexts = messages.map(m => m.content.toLowerCase()).join(' ');
    const rapportHits = rapportKeywords.reduce((acc, k) => acc + (allTexts.includes(k) ? 1 : 0), 0);
    const rapport = Math.min(100, Math.round((rapportHits / 6) * 100));

    const riskKeywords = ['drunk', 'alcohol', 'drink', 'party', 'unprotected', 'no condom', 'unsafe', 'random', 'tonight'];
    const riskHits = riskKeywords.reduce((acc, k) => acc + (allTexts.includes(k) ? 1 : 0), 0);
    const risk = Math.min(100, Math.round((riskHits / 6) * 100));

    return { trust, rapport, risk };
  }, [messages]);

  // LLM-based score analysis function
  const analyzeScoresWithLLM = useCallback(async () => {
    if (!api || messages.length === 0 || isAnalyzingScores) {
      console.log('[ScoreAnalysis] analyzeScoresWithLLM skipped: api?', !!api, 'messagesLen', messages.length, 'isAnalyzingScores', isAnalyzingScores);
      return;
    }

    // Ensure we only analyze once per new user message
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    if (!lastUserMsg) return;
    console.log('[ScoreAnalysis] analyzeScoresWithLLM lastUserMsg', { id: lastUserMsg.id, contentLen: lastUserMsg.content.length });
    if (lastAnalyzedUserMessageIdRef.current === lastUserMsg.id) {
      console.log('[ScoreAnalysis] skipped: already analyzed for userMsgId', lastUserMsg.id);
      return;
    }
    console.log('[ScoreAnalysis] proceeding to analyze userMsgId', lastUserMsg.id);
    lastAnalyzedUserMessageIdRef.current = lastUserMsg.id;

    setIsAnalyzingScores(true);
    try {
      const conversationHistory = messages.map(msg => ({
        role: msg.role,
        content: msg.content
      }));

      const scores = await api.analyzeConversationScores(conversationHistory, conversationData.scenarioId);
      console.log('[ScoreAnalysis] analysis complete. scores', scores);
      setCurrentScores(scores);
    } catch (error) {
      console.error('[ScoreAnalysis] Failed to analyze scores with LLM:', error);
      // Fallback to keyword-based analysis
      const fallbackScores = calculateFallbackScores();
      console.log('[ScoreAnalysis] fallback scores', fallbackScores);
      setCurrentScores(fallbackScores);
    } finally {
      setIsAnalyzingScores(false);
      console.log('[ScoreAnalysis] analyzeScoresWithLLM finished. isAnalyzingScores=false');
    }
  }, [api, messages, conversationData.scenarioId, isAnalyzingScores, calculateFallbackScores]);

  // Use current scores from state
  const { trust: trustScore, rapport: rapportScore, risk: riskScore } = currentScores;

  // Function to trigger analysis after user message
  const triggerScoreAnalysis = useCallback(() => {
    // Small delay to ensure message is added to state; debounce to avoid duplicates
    if (analysisTimeoutRef.current) {
      console.log('[ScoreAnalysis] triggerScoreAnalysis: clearing pending timer');
      window.clearTimeout(analysisTimeoutRef.current);
    }
    console.log('[ScoreAnalysis] triggerScoreAnalysis: scheduling analysis in 120ms');
    analysisTimeoutRef.current = window.setTimeout(() => {
      console.log('[ScoreAnalysis] triggerScoreAnalysis: timer fired, calling analyzeScoresWithLLM');
      analyzeScoresWithLLM();
    }, 120);
  }, [analyzeScoresWithLLM]);

  // Clean up any pending analysis timer on unmount
  useEffect(() => {
    return () => {
      if (analysisTimeoutRef.current) {
        window.clearTimeout(analysisTimeoutRef.current);
        analysisTimeoutRef.current = null;
        console.log('[ScoreAnalysis] cleanup: cleared pending analysis timer');
      }
    };
  }, []);

  // Initialize scores with fallback calculation on first load
  useEffect(() => {
    if (messages.length === 0) {
      setCurrentScores({ trust: 0, rapport: 0, risk: 0 });
    }
  }, [messages.length]);

  // Track and surface "gains" overlays when HUD values change
  useEffect(() => {
    const prev = prevScoresRef.current;
    const addGain = (label: string, delta: number) => {
      if (!delta) return;
      const id = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setGains((g) => [...g, { id, label, delta }]);
      // Auto-remove after animation
      setTimeout(() => setGains((g) => g.filter((x) => x.id !== id)), 1400);
    };
    const dTrust = Math.max(0, trustScore - prev.trust);
    const dRapport = Math.max(0, rapportScore - prev.rapport);
    const dRisk = Math.max(0, prev.risk - riskScore); // lower risk is good
    if (dTrust) addGain('Trust', dTrust);
    if (dRapport) addGain('Rapport', dRapport);
    if (dRisk) addGain('Risk ↓', dRisk);
    prevScoresRef.current = { trust: trustScore, rapport: rapportScore, risk: riskScore };
  }, [trustScore, rapportScore, riskScore]);

  const scenarioGoals = useMemo(() => ({
    'college-party': 'Practice discussing safety, consent, and responsible decision-making at parties',
    'travel-romance': 'Navigate health considerations and safety while traveling internationally', 
    'relationship-milestone': 'Communicate about STI testing, protection, and comfort levels in relationships',
    'dating-app': 'Discuss safety and getting to know someone from online dating'
  }), []);

  const suggestions = useMemo(() => [
    "I want to make sure we're both safe and comfortable.",
    "Let's discuss protection and what we're both comfortable with.",
    "Maybe we should slow down and get to know each other better first."
  ], []);

  const randomSuggestion = useCallback(() => {
    const idx = Math.floor(Math.random() * suggestions.length);
    setUserInput(suggestions[idx]);
  }, [suggestions]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const initializeConversation = useCallback(async (_deepseekApi: DeepseekApi) => {
    // Hardcoded opening line per scenario (not AI-generated)
    const openerByScenario: Record<string, (name: string) => string> = {
      'college-party': (name) => `Hey! I noticed you across the room — I'm ${name}. This party's pretty wild, right? Want to step outside and chat for a sec?`,
      'travel-romance': (name) => `Excuse me — you look a bit lost! I'm ${name}. This stall is my favorite; want a hand ordering something authentic?`,
      'relationship-milestone': () => `I love how comfortable we've become lately. I've been thinking... maybe it's time we talk about taking things a bit further?`,
      'dating-app': () => `You're even cuter in person. Our chats have been great — want to find somewhere quieter to keep talking?`,
    };

    const opener = (openerByScenario[conversationData.scenarioId] || ((_name: string) => `Hi there — good to see you. How are you feeling about tonight?`))(conversationData.npcName);

    setIsLoading(false);
    setIsStreaming(false);
    setMessages([{ id: 'ai-intro', role: 'assistant', content: opener, timestamp: new Date() }]);
  }, [conversationData.scenarioId, conversationData.npcName]);

  useEffect(() => {
    if (apiKey) {
      const deepseekApi = new DeepseekApi(apiKey);
      setApi(deepseekApi);
      initializeConversation(deepseekApi);
    }
  }, [apiKey, initializeConversation]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Simple combo system: consecutive helpful messages increase streak
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'user') return;
    const text = last.content.toLowerCase();
    const helpful = ['consent', 'boundary', 'boundaries', 'protection', 'condom', 'sti', 'testing', 'safe', 'comfortable', 'birth control'].some(k => text.includes(k));
    const now = Date.now();
    if (helpful) {
      // within 20s window continues combo
      if (now - lastComboAtRef.current < 20000) {
        setCombo((c) => Math.min(9, c + 1));
      } else {
        setCombo(1);
      }
      lastComboAtRef.current = now;
    } else if (now - lastComboAtRef.current > 20000) {
      setCombo(0);
    }
  }, [messages]);

  // Quick-select suggestions via keyboard 1/2/3
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isLoading || isStreaming || conversationEnded) return;
      if (['1','2','3'].includes(e.key)) {
        const idx = parseInt(e.key, 10) - 1;
        const text = suggestions[idx];
        if (text) setUserInput(text);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isLoading, isStreaming, conversationEnded, suggestions]);

  // Use API key from environment variables
  useEffect(() => {
    const envKey = import.meta.env.VITE_OPENAI_API_KEY;
    
    if (envKey && typeof envKey === 'string' && envKey.trim().length > 0) {
      setApiKey(envKey.trim());
    } else {
      console.error('VITE_OPENAI_API_KEY environment variable is not set or empty');
      toast({
        title: "Configuration Error",
        description: "API key not found in environment variables. Please restart the dev server after setting your .env file.",
        variant: "destructive"
      });
    }
  }, [toast]);

  const handleEndConversation = useCallback(async (finalMessages?: Message[]) => {
    if (!api || conversationEnded) return;

    setConversationEnded(true);
    setIsLoading(true);

    try {
      const messagesForEvaluation = finalMessages || messages;
      const conversationHistory = messagesForEvaluation.map(msg => ({
        role: msg.role,
        content: msg.content
      }));

      const evaluation = await api.evaluateScenario(
        conversationData.scenarioId,
        conversationHistory,
        scenarioGoals[conversationData.scenarioId as keyof typeof scenarioGoals] || 'Complete the conversation scenario'
      );

      setEvaluation(evaluation);
      playSfx('success');
    } catch (error) {
      console.error('Evaluation error:', error);
      setEvaluation({
        success: false,
        score: 0,
        feedback: "Unable to evaluate conversation.",
        summary: "Technical error occurred during evaluation."
      });
    } finally {
      setIsLoading(false);
    }
  }, [api, conversationEnded, messages, conversationData.scenarioId, scenarioGoals]);

  const handleSendMessage = useCallback(async () => {
    if (!userInput.trim() || !api || isLoading || conversationEnded) return;

    const newUserMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: userInput.trim(),
      timestamp: new Date()
    };

    setMessages(prev => [...prev, newUserMessage]);
    setUserInput('');
    setIsLoading(true);
    setIsStreaming(true);
    playSfx('send');

    // Trigger score analysis after user sends message
    triggerScoreAnalysis();

    try {
      const conversationHistory = [...messages, newUserMessage];
      const systemPrompt = api.getScenarioSystemPrompt(conversationData.scenarioId, conversationData.npcName);
      
      const chatMessages = [
        { role: 'system' as const, content: systemPrompt },
        ...conversationHistory
          .filter(msg => msg.role !== 'system')
          .map(msg => ({
            role: msg.role as 'user' | 'assistant',
            content: msg.content
          }))
      ];

      const aiId = (Date.now() + 1).toString();
      setMessages(prev => [...prev, { id: aiId, role: 'assistant', content: '', timestamp: new Date() }]);
      const controller = new AbortController();
      abortRef.current = controller;
      let first = true;
      await api.chatStream(chatMessages, (token) => {
        if (first) { playSfx('tokenStart'); first = false; }
        setMessages(prev => prev.map(m => m.id === aiId ? { ...m, content: m.content + token } : m));
      }, controller.signal);
      playSfx('tokenEnd');

      // Check if conversation should end (after 4+ exchanges)
      if (conversationHistory.filter(msg => msg.role === 'user').length >= 4) {
        setTimeout(() => {
          handleEndConversation();
        }, 2000);
      }

    } catch (error: unknown) {
      if ((error as Error)?.name !== 'AbortError') {
        toast({
          title: "Error",
          description: "Failed to get AI response. Please try again.",
          variant: "destructive"
        });
        playSfx('error');
      }
    } finally {
      setIsStreaming(false);
      setIsLoading(false);
      abortRef.current = null;
    }
  }, [userInput, api, isLoading, conversationEnded, messages, conversationData.scenarioId, conversationData.npcName, triggerScoreAnalysis, toast, handleEndConversation]);

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!apiKey) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 via-indigo-50 to-purple-100 p-4">
        <div className="max-w-2xl mx-auto pt-8 scale-in">
          <Button
            variant="outline"
            onClick={onBack}
            className="mb-6 hover-lift transition-smooth"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Game
          </Button>

          <Card className="p-8 shadow-2xl border-2 border-purple-200 hover-lift transition-smooth">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-12 h-12 rounded-full bg-purple-100 flex items-center justify-center">
                <Shield className="h-6 w-6 text-purple-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-900">Configuration Required</h2>
            </div>

            <div className="space-y-4">
              <p className="text-gray-700 text-lg">
                You're about to enter <strong className="text-purple-600">{conversationData.setting}</strong> with <strong className="text-purple-600">{conversationData.npcName}</strong>.
              </p>

              <div className="p-4 bg-yellow-50 border-l-4 border-yellow-400 rounded-r-lg">
                <p className="text-sm text-yellow-900 font-medium">
                  Please set <code className="bg-yellow-100 px-2 py-0.5 rounded">VITE_OPENAI_API_KEY</code> in your <code className="bg-yellow-100 px-2 py-0.5 rounded">.env</code> file to enable AI conversations.
                </p>
              </div>

              <div className="mt-4 p-4 bg-gray-900 rounded-xl border border-gray-700">
                <p className="text-xs text-gray-400 mb-2 font-semibold">.env file:</p>
                <code className="text-sm font-mono text-green-400">VITE_OPENAI_API_KEY=your_api_key_here</code>
              </div>

              <Button onClick={onBack} className="w-full mt-6 hover-lift transition-smooth py-3">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Return to Game
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-orange-50 p-4 sm:p-8 lg:p-24">
      <div className="max-w-6xl mx-auto scale-in">

        <div className={`${evaluation ? 'grid grid-cols-1 xl:grid-cols-4' : 'grid grid-cols-1'} gap-6`}>
          {/* Chat Area */}
          <div className={evaluation ? 'xl:col-span-3' : 'max-w-4xl mx-auto w-full'}>
            <Card className="relative h-[72vh] sm:h-[78vh] min-h-[560px] flex flex-col border-2 border-purple-200 shadow-2xl transition-smooth hover:shadow-[0_20px_60px_rgba(139,92,246,0.3)]">
              <div className="relative p-4 sm:p-5 border-b bg-gradient-to-r from-blue-50 via-purple-50 to-pink-50 backdrop-blur">
                <div className="flex items-center gap-3 mb-4 slide-in-left">
                  <div className="w-12 h-12 bg-gradient-to-br from-purple-500 to-pink-500 rounded-full flex items-center justify-center text-white font-bold text-lg float-y shadow-lg ring-2 ring-purple-200">
                    {conversationData.npcName[0]}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-bold text-lg truncate text-gray-900">{conversationData.npcName}</h3>
                    <p className="text-sm text-gray-600 truncate flex items-center gap-1">
                      <span className="inline-block w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
                      Active conversation
                    </p>
                  </div>
                </div>
                {/* Move HUD bars to a separate row for better responsiveness */}
                <div className="grid grid-cols-3 gap-2 sm:gap-4">
                  <HudBar 
                    label="Trust" 
                    value={trustScore} 
                    icon={<Shield className="h-3 w-3" />} 
                    gradient="linear-gradient(90deg,#22c55e,#3b82f6)" 
                    isAnalyzing={isAnalyzingScores}
                  />
                  <HudBar 
                    label="Rapport" 
                    value={rapportScore} 
                    icon={<Heart className="h-3 w-3" />} 
                    gradient="linear-gradient(90deg,#f472b6,#a78bfa)" 
                    isAnalyzing={isAnalyzingScores}
                  />
                  <HudBar 
                    label="Risk" 
                    value={riskScore} 
                    icon={<AlertTriangle className="h-3 w-3" />} 
                    gradient="linear-gradient(90deg,#f59e0b,#ef4444)" 
                    isAnalyzing={isAnalyzingScores}
                  />
                </div>

                {/* Floating gains overlay */}
                <div className="pointer-events-none absolute right-3 top-3 space-y-1">
                  {gains.map(g => (
                    <div key={g.id} className="flex items-center gap-1.5 rounded-lg glass-dark px-3 py-1.5 text-xs font-semibold text-white shadow-lg score-popup border border-yellow-400/30">
                      <Sparkles className="h-3.5 w-3.5 text-yellow-300 animate-pulse" />
                      <span>{g.label} +{Math.min(99, g.delta)}</span>
                    </div>
                  ))}
                </div>

                {/* Combo badge */}
                {combo > 1 && (
                  <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -bottom-7 flex items-center gap-1.5 rounded-full bg-gradient-to-r from-rose-600 to-orange-600 text-white px-4 py-2 text-sm font-bold shadow-lg bounce-in border-2 border-orange-400">
                    <Flame className="h-4 w-4 animate-pulse" /> Combo x{combo}
                  </div>
                )}
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,0.8),rgba(255,255,255,0))]">
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'} fade-in-up`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[80%] p-4 rounded-2xl border shadow-md text-sm sm:text-base transition-smooth hover:shadow-lg ${
                        message.role === 'user'
                          ? 'bg-gradient-to-br from-blue-500 to-blue-600 text-white border-blue-400 rounded-br-sm'
                          : message.role === 'system'
                          ? 'bg-gradient-to-r from-yellow-50 to-amber-50 text-yellow-900 text-center w-full border-yellow-200'
                          : 'bg-white text-gray-800 border-gray-200 rounded-bl-sm'
                      }`}
                    >
                      <p className="whitespace-pre-wrap leading-relaxed">{message.content}{message.role === 'assistant' && isStreaming && message.id === messages[messages.length - 1]?.id ? <span className="blinking-cursor">▍</span> : null}</p>
                      <p className="text-[10px] sm:text-[11px] mt-2 opacity-60 font-medium">
                        {message.timestamp.toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ))}
                
                {/* Typing indicator when AI is streaming */}
                {isStreaming && (
                  <div className="flex justify-start fade-in">
                    <div className="bg-white text-gray-600 px-4 py-3 rounded-2xl rounded-bl-sm border border-gray-200 shadow-md inline-flex items-center gap-2">
                      <span className="inline-block w-2.5 h-2.5 bg-purple-400 rounded-full animate-bounce [animation-delay:-0.2s]"></span>
                      <span className="inline-block w-2.5 h-2.5 bg-purple-500 rounded-full animate-bounce"></span>
                      <span className="inline-block w-2.5 h-2.5 bg-purple-400 rounded-full animate-bounce [animation-delay:0.2s]"></span>
                      <span className="text-xs font-medium ml-1">Typing...</span>
                    </div>
                  </div>
                )}

                {isLoading && !isStreaming && (
                  <div className="flex justify-start fade-in">
                    <div className="bg-white px-4 py-3 rounded-2xl rounded-bl-sm border border-gray-200 shadow-md flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin text-purple-500" />
                      <span className="text-xs font-medium text-gray-600">Processing...</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
              
              {!conversationEnded && (
                <div className="p-4 sm:p-5 border-t bg-gradient-to-r from-gray-50 to-purple-50 space-y-3">
                  {/* Quick suggestions to guide healthy communication */}
                  <div className="flex flex-wrap gap-2 items-center">
                    {suggestions.map((s, i) => (
                      <Button
                        key={i}
                        variant="outline"
                        size="sm"
                        onClick={() => setUserInput(s)}
                        className="text-xs text-left justify-start h-auto py-2.5 px-3 flex-1 min-w-0 sm:flex-none sm:min-w-[200px] hover-lift transition-smooth border-purple-200 hover:border-purple-400 hover:bg-purple-50"
                        disabled={isLoading || isStreaming}
                        title={`Shortcut: ${i + 1}`}
                      >
                        <span className="mr-1.5 text-base">{i === 0 ? '💡' : i === 1 ? '🛡️' : '⏸️'}</span>
                        <span className="truncate font-medium">"{s}"</span>
                      </Button>
                    ))}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={randomSuggestion}
                      disabled={isLoading || isStreaming}
                      title="Pick a random suggestion"
                      className="shrink-0 hover-lift transition-smooth bg-purple-100 hover:bg-purple-200 border border-purple-300"
                    >
                      <Dice6 className="h-4 w-4 mr-1.5" /> Hint
                    </Button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      value={userInput}
                      onChange={(e) => setUserInput(e.target.value)}
                      onKeyPress={handleKeyPress}
                      placeholder="Type your message or choose a suggestion..."
                      disabled={isLoading || isStreaming}
                      className="flex-1 border-2 border-purple-200 focus:border-purple-400 focus:ring-2 focus:ring-purple-200 transition-smooth px-4 py-3 text-base rounded-xl"
                    />
                    <div className="flex gap-2">
                      <Button
                        onClick={handleSendMessage}
                        disabled={!userInput.trim() || isLoading || isStreaming}
                        className="flex-1 sm:flex-none hover-lift transition-smooth bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 shadow-md px-5 py-3 rounded-xl"
                      >
                        <Send className="h-4 w-4 sm:mr-0" />
                        <span className="ml-2 sm:hidden font-semibold">Send</span>
                      </Button>
                      {isStreaming ? (
                        <Button
                          variant="destructive"
                          onClick={() => { abortRef.current?.abort(); }}
                          disabled={!isStreaming}
                          title="Stop generation"
                          className="flex-1 sm:flex-none hover-lift transition-smooth shadow-md px-4 py-3 rounded-xl"
                        >
                          <Square className="h-4 w-4 mr-1" />
                          <span className="hidden sm:inline font-semibold">Stop</span>
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        onClick={() => handleEndConversation()}
                        disabled={isLoading || isStreaming}
                        className="flex-1 sm:flex-none text-xs sm:text-sm hover-lift transition-smooth border-2 border-purple-300 hover:bg-purple-50 px-4 py-3 rounded-xl"
                      >
                        <span className="hidden sm:inline font-semibold">End & Evaluate</span>
                        <span className="sm:hidden font-semibold">Evaluate</span>
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

          {/* Evaluation Panel (only after report is available) */}
          {evaluation && (
            <div className="space-y-4 scale-in">
              {/* Scenario Goal moved out of chat page to top HUD in Conversation.tsx */}

              <Card className="p-6 shadow-xl border-2 hover-lift transition-smooth">
                <div className="flex items-center gap-3 mb-5">
                  {evaluation.success ? (
                    <div className="w-12 h-12 rounded-full bg-green-100 flex items-center justify-center bounce-in">
                      <CheckCircle className="h-7 w-7 text-green-600" />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center shake">
                      <XCircle className="h-7 w-7 text-red-600" />
                    </div>
                  )}
                  <h3 className="font-bold text-xl">
                    {evaluation.success ? 'Great Job!' : 'Keep Practicing'}
                  </h3>
                </div>

                <div className="space-y-4">
                  <div className="p-4 bg-gradient-to-r from-blue-50 to-purple-50 rounded-xl border border-blue-200">
                    <p className="text-sm font-bold mb-2 text-gray-700">Final Score</p>
                    <p className="text-3xl font-bold text-purple-600 mb-2">
                      {evaluation.score === null ? 'N/A' : `${evaluation.score}/100`}
                    </p>
                    <div className="w-full bg-gray-200 rounded-full h-3 overflow-hidden shadow-inner">
                      <div
                        className="h-3 rounded-full transition-all duration-1000 ease-out"
                        style={{
                          width: `${evaluation.score === null ? 0 : evaluation.score}%`,
                          background: evaluation.score && evaluation.score >= 70
                            ? 'linear-gradient(90deg, #10b981, #3b82f6)'
                            : evaluation.score && evaluation.score >= 50
                            ? 'linear-gradient(90deg, #f59e0b, #f97316)'
                            : 'linear-gradient(90deg, #ef4444, #dc2626)'
                        }}
                      />
                    </div>
                  </div>

                  <div className="p-4 bg-white rounded-xl border border-gray-200">
                    <p className="text-sm font-bold mb-2 text-gray-700 flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-yellow-500" />
                      Summary
                    </p>
                    <p className="text-sm text-gray-700 leading-relaxed">{evaluation.summary}</p>
                  </div>

                  <div className="p-4 bg-white rounded-xl border border-gray-200">
                    <p className="text-sm font-bold mb-2 text-gray-700 flex items-center gap-2">
                      <Heart className="h-4 w-4 text-pink-500" />
                      Feedback
                    </p>
                    <p className="text-sm text-gray-700 leading-relaxed">{evaluation.feedback}</p>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Lightweight HUD bar component
const HudBar: React.FC<{
  label: string;
  value: number;
  icon?: React.ReactNode;
  gradient: string;
  isAnalyzing?: boolean;
}> = ({ label, value, icon, gradient, isAnalyzing = false }) => (
  <div className="transition-smooth">
    <div className="flex items-center justify-between text-[11px] font-semibold text-gray-700 mb-1.5">
      <span className="flex items-center gap-1.5">
        {icon}
        {label}
        {isAnalyzing && (
          <span className="inline-block w-2 h-2 ml-1 bg-blue-500 rounded-full animate-pulse" title="AI analyzing..."></span>
        )}
      </span>
      <span className="text-xs font-bold">{Math.max(0, Math.min(100, Math.round(value)))}%</span>
    </div>
    <div className="w-full bg-gray-200/80 rounded-full h-2.5 overflow-hidden shadow-inner">
      <div
        className={`h-2.5 rounded-full transition-all duration-500 ease-out ${isAnalyzing ? 'animate-pulse' : ''}`}
        style={{
          width: `${Math.max(0, Math.min(100, value))}%`,
          background: gradient
        }}
      />
    </div>
  </div>
);

// (Quest Log removed per request)
