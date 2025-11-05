import React, { useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AIConversationScene } from '@/components/AIConversationScene';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ArrowLeft, Gamepad2, Heart, X } from 'lucide-react';

interface ConversationData {
  scenarioId: string;
  npcName: string;
  npcSprite: string;
  setting: string;
}

const Conversation: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
  // Get conversation data from URL parameters
  const scenarioId = searchParams.get('scenarioId');
  const npcName = searchParams.get('npcName');
  const npcSprite = searchParams.get('npcSprite');
  const setting = searchParams.get('setting');

  // If required parameters are missing, show error page
  if (!scenarioId || !npcName || !npcSprite || !setting) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-orange-50 p-4">
        <div className="max-w-2xl mx-auto pt-8 scale-in">
          <Button
            variant="outline"
            onClick={() => navigate('/')}
            className="mb-6 hover-lift transition-smooth"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Game
          </Button>

          <Card className="p-8 shadow-xl border-2 hover-lift transition-smooth">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center">
                <X className="h-6 w-6 text-red-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-900">Invalid Conversation</h2>
            </div>
            <p className="text-gray-600 mb-6 text-lg">
              The conversation parameters are missing or invalid. Please start a conversation from the game.
            </p>
            <Button onClick={() => navigate('/')} className="w-full sm:w-auto hover-lift">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Return to Game
            </Button>
          </Card>
        </div>
      </div>
    );
  }

  const conversationData: ConversationData = {
    scenarioId,
    npcName,
    npcSprite,
    setting
  };

  const scenarioDescription = useMemo(() => {
    const goals: Record<string, string> = {
      'college-party': 'Practice boundary-setting and consent under social pressure at parties',
      'travel-romance': 'Handle safety and health talks abroad amid impulsive suggestions',
      'relationship-milestone': 'Discuss testing, protection, and boundaries when a partner pushes to move faster',
      'dating-app': 'Navigate consent and protection when a confident match pushes to escalate quickly'
    };
    return goals[scenarioId] ?? setting;
  }, [scenarioId, setting]);

  const handleBack = () => {
    navigate('/');
  };

  // Allow quick exit with Escape key
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="relative h-safe-screen pb-[env(safe-area-inset-bottom)]">
      {/* Game HUD Overlay */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-40 fade-in">
        <div className="mx-auto max-w-5xl px-3 sm:px-4 pt-[env(safe-area-inset-top)] sm:pt-3">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 glass-dark p-2 shadow-lg transition-smooth hover:border-white/20">
            {/* Left: Pause/Back */}
            <div className="pointer-events-auto">
              <Button
                variant="outline"
                size="sm"
                onClick={handleBack}
                className="hover-lift border-white/20 bg-white/5 hover:bg-white/10 text-white transition-smooth"
              >
                <X className="h-4 w-4 mr-2" /> Exit
              </Button>
            </div>

            <div className="flex min-w-0 items-center gap-2 text-slate-100">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-fuchsia-500 to-pink-500 text-xs font-bold shadow-lg float-y">
                {conversationData.npcName[0]}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs sm:text-sm font-semibold">{conversationData.npcName}</div>
                <div className="truncate text-[11px] text-slate-300">{conversationData.setting}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Scanlines + Vignette overlay for retro feel */}
      <div
        className="pointer-events-none fixed inset-0 z-30 mix-blend-multiply"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(0,0,0,0.08) 0px, rgba(0,0,0,0.08) 1px, transparent 2px, transparent 4px)'
        }}
      />
      <div
        className="pointer-events-none fixed inset-0 z-30"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(0,0,0,0) 60%, rgba(0,0,0,0.35) 100%)'
        }}
      />

      {/* Core Conversation Scene */}
      <AIConversationScene conversationData={conversationData} onBack={handleBack} />

      {/* Controls hint (desktop only); hide on mobile to avoid covering input */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 hidden sm:block mb-[env(safe-area-inset-bottom)] fade-in">
        <div className="mx-auto flex max-w-5xl items-center justify-center gap-2 px-4 mb-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 glass-dark px-4 py-2 text-[11px] text-slate-200 shadow-lg transition-smooth hover:border-white/20 hover:bg-slate-900/80">
            <Gamepad2 className="h-3.5 w-3.5 opacity-80" />
            <span className="opacity-90 font-medium">Enter = Send</span>
            <span className="opacity-30">|</span>
            <span className="opacity-90 font-medium">1-3 = Suggestions</span>
            <span className="opacity-30">|</span>
            <span className="opacity-90 font-medium">Esc = Exit</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Conversation;
