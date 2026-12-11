import React, { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth-context';
import { BotFace } from './ai/BotFace';
import { APP_DIAL_LARGE } from './app-shell/app-art-data';
import { usePatientAppIcons } from '../lib/app-look';

export const ChatbotButton: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { role } = useAuth();
  const { t } = useTranslation('common');
  const appIcons = usePatientAppIcons();
  const [showTooltip, setShowTooltip] = useState(false);
  const targetRoute = role === 'patient' ? '/patient/ai-chat' : '/ai-chat';

  // Don't show the button if we're already on either AI chat page.
  if (location.pathname === '/ai-chat' || location.pathname === '/patient/ai-chat') {
    return null;
  }

  const handleClick = () => {
    navigate(targetRoute);
  };

  return (
    <>
      {/* Floating chatbot button */}
      {/* Patients on phones reach the AI Assistant from the top bar, so the floating button cannot cover page buttons (QA-108). */}
      {/* Patient: the button sits at the far end from the side menu (right in English, left in Arabic), so in Arabic it
          no longer covers the menu's Collapse button. */}
      <div className={`chatbot-fab fixed bottom-[calc(1.5rem+var(--safe-bottom))] z-50 ${role === 'patient' ? 'end-6 hidden lg:block' : 'right-6'}`}>
        <div className="relative">
          {/* Tooltip */}
          {showTooltip && (
            <div className={`absolute bottom-full ${role === 'patient' ? 'end-0' : 'right-0'} mb-2 px-4 py-2 bg-gray-900 text-white text-sm rounded-lg shadow-lg whitespace-nowrap animate-fade-in`}>
              {t('chatbot.tooltip', { defaultValue: 'Chat with AI Health Assistant' })}
              <div className={`absolute bottom-0 ${role === 'patient' ? 'end-6' : 'right-6'} transform translate-y-1/2 rotate-45 w-2 h-2 bg-gray-900`}></div>
            </div>
          )}

          {role === 'patient' ? (
            /* Patient (rezhina, Messages + AI demo v22): a round bot button in the CeenAiX logo blue. The blue ripple
               plays only while the pointer is on it (or it has keyboard focus), never at rest; the "AI" badge stays still. */
            <button
              type="button"
              onClick={handleClick}
              onMouseEnter={() => setShowTooltip(true)}
              onMouseLeave={() => setShowTooltip(false)}
              onFocus={() => setShowTooltip(true)}
              onBlur={() => setShowTooltip(false)}
              className="group relative block h-14 w-14 rounded-full outline-none focus-visible:ring-4 focus-visible:ring-sky-200"
              aria-label={t('chatbot.ariaOpen', { defaultValue: 'Open AI Health Assistant' })}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-full bg-[#0078A8] opacity-0 group-hover:animate-ping group-hover:opacity-20 group-focus-visible:animate-ping group-focus-visible:opacity-20 motion-reduce:group-hover:animate-none motion-reduce:group-focus-visible:animate-none"
              />
              {appIcons ? (
                // Website look: the same AI dial as the app's bottom bar.
                <span
                  aria-hidden="true"
                  className="relative -m-2 block h-[72px] w-[72px] rounded-full shadow-[0_12px_22px_-8px_rgba(10,53,88,0.6)] [&>svg]:h-[72px] [&>svg]:w-[72px]"
                  dangerouslySetInnerHTML={{ __html: APP_DIAL_LARGE }}
                />
              ) : (
              <span className="relative grid h-14 w-14 place-items-center rounded-full bg-[radial-gradient(circle_at_32%_26%,#1FB6D4_0%,#0078A8_48%,#0A3558_100%)] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),inset_0_-4px_8px_rgba(10,53,88,0.45),0_10px_18px_-4px_rgba(0,180,204,0.42),0_4px_6px_-4px_rgba(10,53,88,0.45)]">
                <BotFace className="h-[30px] w-[30px] drop-shadow-[0_1.5px_1.5px_rgba(10,53,88,0.5)]" />
              </span>
              )}
              <span
                aria-hidden
                className="absolute -left-1.5 -top-1.5 z-[2] rounded-full bg-gradient-to-r from-[#F97316] to-[#EC4899] px-1.5 py-1 text-[11px] font-extrabold leading-none text-white shadow-[0_2px_6px_-1px_rgba(236,72,153,0.45)]"
              >
                AI
              </span>
            </button>
          ) : (
            <>
            {/* Main button */}
            <button
              type="button"
              onClick={handleClick}
              onMouseEnter={() => setShowTooltip(true)}
              onMouseLeave={() => setShowTooltip(false)}
              className="group relative bg-gradient-to-r from-blue-600 to-cyan-600 text-white rounded-full p-4 shadow-lg hover:shadow-2xl transition-all duration-300 hover:scale-110 focus:outline-none focus:ring-4 focus:ring-blue-300"
              aria-label={t('chatbot.ariaOpen', { defaultValue: 'Open AI Health Assistant' })}
            >
              {/* Pulse animation ring */}
              <div className="absolute inset-0 rounded-full bg-blue-600 animate-ping opacity-20"></div>

              {/* Icon */}
              <div className="relative">
                <MessageCircle className="w-6 h-6" />

                {/* Online indicator dot */}
                <div className="absolute -top-1 -right-1 w-3 h-3 bg-green-400 rounded-full border-2 border-white animate-pulse"></div>
              </div>
            </button>

            {/* Badge for new feature */}
            <div className="absolute -top-2 -left-2 bg-gradient-to-r from-orange-500 to-pink-500 text-white text-xs font-bold px-2 py-1 rounded-full shadow-lg animate-bounce">
              AI
            </div>
            </>
          )}
        </div>
      </div>

      {/* Add animation styles */}
      <style>{`
        @keyframes fade-in {
          from {
            opacity: 0;
            transform: translateY(10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fade-in 0.2s ease-out;
        }
      `}</style>
    </>
  );
};
