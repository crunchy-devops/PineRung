import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollaboratorPresence, WSMessage } from '../shared/types.ts';

interface UsePineRungSocketOptions {
  userName: string;
  authToken?: string | null;
  activeDiagramId: string;
  activeBranch: string;
  onMessage: (msg: WSMessage) => void;
}

export function usePineRungSocket({
  userName,
  authToken,
  activeDiagramId,
  activeBranch,
  onMessage,
}: UsePineRungSocketOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;

  const [connected, setConnected] = useState(false);
  const [collaborators, setCollaborators] = useState<CollaboratorPresence[]>([]);
  const [remoteCursors, setRemoteCursors] = useState<
    Record<string, { name: string; color: string; diagramId: string; branch: string; cursorLine: number }>
  >({});

  const sendRaw = useCallback((payload: Record<string, unknown>) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      const socket = new WebSocket(url);
      wsRef.current = socket;

      socket.onopen = () => {
        if (unmounted) {
          socket.close();
          return;
        }
        retryCountRef.current = 0;
        setConnected(true);
        if (authTokenRef.current) {
          socket.send(JSON.stringify({ type: 'auth:bind', token: authTokenRef.current }));
        }
        socket.send(
          JSON.stringify({
            type: 'presence:join',
            name: userName,
            diagramId: activeDiagramId,
            branch: activeBranch,
            cursorLine: 1,
          })
        );
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WSMessage;
          if (msg.type === 'presence:state') {
            setCollaborators(msg.users);
          } else if (msg.type === 'cursor:moved') {
            setRemoteCursors((prev) => ({
              ...prev,
              [msg.clientId]: {
                name: msg.name,
                color: msg.color,
                diagramId: msg.diagramId,
                branch: msg.branch,
                cursorLine: msg.cursorLine,
              },
            }));
          }
          onMessageRef.current(msg);
        } catch {
          // Ignore malformed WS payloads
        }
      };

      socket.onclose = () => {
        if (unmounted) return;
        setConnected(false);
        const delay = Math.min(8000, 600 * Math.pow(1.6, retryCountRef.current++));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (connected) {
      sendRaw({ type: 'auth:bind', token: authToken || '' });
      sendRaw({
        type: 'presence:join',
        name: userName,
        diagramId: activeDiagramId,
        branch: activeBranch,
      });
    }
  }, [connected, authToken, userName, activeDiagramId, activeBranch, sendRaw]);

  const sendDocUpdate = useCallback(
    (diagramId: string, branch: string, source: string, updatedBy: string) => {
      sendRaw({
        type: 'doc:update',
        diagramId,
        branch,
        source,
        updatedBy,
      });
    },
    [sendRaw]
  );

  const sendCursorMove = useCallback(
    (diagramId: string, branch: string, cursorLine: number) => {
      sendRaw({
        type: 'cursor:move',
        diagramId,
        branch,
        cursorLine,
      });
    },
    [sendRaw]
  );

  return {
    connected,
    collaborators,
    remoteCursors,
    sendDocUpdate,
    sendCursorMove,
  };
}
