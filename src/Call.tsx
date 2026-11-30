import { useState, useEffect, useRef, useCallback } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { supabase } from "./supabase";
import "./Call.css";

type FriendProfile = {
  user_id: string;
  username: string | null;
  display_name: string | null;
};

type CallProps = {
  roomId?: string;
  meetingCode: string;
  onEndCall: () => void | Promise<void>;
  friends: FriendProfile[];
  currentUserId: string;
};

type RoomPerson = {
  id: string;
  user_id: string;
  status: string;
  profile?: FriendProfile;
};

export default function Call({
  roomId,
  meetingCode,
  onEndCall,
  friends,
  currentUserId,
}: CallProps) {
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [cameraError, setCameraError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [connected, setConnected] = useState(false);
  const [participantCount, setParticipantCount] = useState(1);
  const [copied, setCopied] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [roomPeople, setRoomPeople] = useState<RoomPerson[]>([]);
  const [inviteBusy, setInviteBusy] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [peopleLoading, setPeopleLoading] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const remoteMediaRef = useRef<HTMLDivElement>(null);

  const loadRoomPeople = useCallback(async () => {
    if (!roomId || !currentUserId) return;
    setPeopleLoading(true);
    try {
      const { data: room, error: roomError } = await supabase
        .from("call_rooms")
        .select("host_id")
        .eq("id", roomId)
        .maybeSingle();
      if (roomError) throw roomError;
      const host = room?.host_id === currentUserId;
      setIsHost(host);

      const { data: participants, error: participantError } = await supabase
        .from("call_participants")
        .select("id, user_id, status")
        .eq("call_id", roomId);
      if (participantError) throw participantError;

      const rows = participants || [];
      const userIds = [...new Set(rows.map(item => item.user_id))];
      let profiles: FriendProfile[] = [];
      if (userIds.length) {
        const { data, error } = await supabase
          .from("profiles")
          .select("user_id, username, display_name")
          .in("user_id", userIds);
        if (error) throw error;
        profiles = (data || []) as FriendProfile[];
      }
      const profileMap = new Map(profiles.map(profile => [profile.user_id, profile]));
      setRoomPeople(rows.map(item => ({
        ...item,
        profile: profileMap.get(item.user_id),
      })));
    } catch (error) {
      const text = error instanceof Error ? error.message : "Unknown error";
      setInviteMessage("Could not refresh participants: " + text);
    } finally {
      setPeopleLoading(false);
    }
  }, [roomId, currentUserId]);

  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(previous => previous + 1), 1000);
    return () => {
      window.clearInterval(timer);
      roomRef.current?.disconnect();
      roomRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;
    const room = new Room();
    roomRef.current = room;

    async function connectToCall() {
      try {
        setCameraError("Connecting to Link Up Calls...");
        const { data, error } = await supabase.functions.invoke("livekit-token", {
          body: { roomId },
        });
        if (error) throw error;
        if (!data?.token || !data?.serverUrl) {
          throw new Error("The call server did not return a valid connection.");
        }
        if (cancelled) return;

        room.on(RoomEvent.ParticipantConnected, () => {
          setParticipantCount(room.remoteParticipants.size + 1);
        });
        room.on(RoomEvent.ParticipantDisconnected, () => {
          setParticipantCount(room.remoteParticipants.size + 1);
        });
        room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
          const element = track.attach();
          element.dataset.participant = participant.identity;
          if (track.kind === Track.Kind.Video) element.classList.add("remote-video");
          remoteMediaRef.current?.appendChild(element);
        });
        room.on(RoomEvent.TrackUnsubscribed, track => {
          track.detach().forEach(element => element.remove());
        });
        room.on(RoomEvent.Disconnected, () => setConnected(false));

        await room.connect(data.serverUrl, data.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        await room.localParticipant.setMicrophoneEnabled(true);
        setMuted(false);
        setConnected(true);
        setParticipantCount(room.remoteParticipants.size + 1);
        setCameraError("");
        void loadRoomPeople();
      } catch (error) {
        if (cancelled) return;
        const errorMessage = error instanceof Error ? error.message : "Unknown connection error";
        setCameraError("Could not connect to call: " + errorMessage);
      }
    }
    void connectToCall();
    return () => {
      cancelled = true;
      room.removeAllListeners();
      void room.disconnect();
      if (roomRef.current === room) roomRef.current = null;
    };
  }, [roomId, loadRoomPeople]);

  useEffect(() => {
    const room = roomRef.current;
    const video = videoRef.current;
    if (!room || !video || !camera) return;
    const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const track = publication?.track;
    if (track) {
      track.attach(video);
      return () => { track.detach(video); };
    }
  }, [camera, connected]);

  async function inviteFriend(friend: FriendProfile) {
    if (!roomId || !isHost || inviteBusy) return;
    setInviteBusy(friend.user_id);
    setInviteMessage("");
    try {
      const existing = roomPeople.find(person => person.user_id === friend.user_id);
      if (existing) {
        const statusText = existing.status === "accepted" ? "already in this call" : "already has an invitation or request";
        throw new Error(`${friend.display_name || friend.username || "This friend"} ${statusText}.`);
      }
      const { error } = await supabase.from("call_participants").insert({
        call_id: roomId,
        user_id: friend.user_id,
        status: "host_invited",
      });
      if (error) {
        if (error.code === "23505") throw new Error("This friend already has a participant entry for this call.");
        throw error;
      }
      setInviteMessage(`Invitation sent to ${friend.display_name || friend.username || "your friend"}.`);
      await loadRoomPeople();
    } catch (error) {
      setInviteMessage(error instanceof Error ? error.message : "Could not send invitation.");
    } finally {
      setInviteBusy("");
    }
  }

  async function toggleMute() {
    const room = roomRef.current;
    if (!room || !connected) { setCameraError("Please wait for the call to connect."); return; }
    try {
      const nextMuted = !muted;
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setMuted(nextMuted);
      setCameraError("");
    } catch { setCameraError("Could not change microphone settings."); }
  }

  async function toggleCamera() {
    const room = roomRef.current;
    if (!room || !connected) { setCameraError("Please wait for the call to connect."); return; }
    try {
      await room.localParticipant.setCameraEnabled(!camera);
      setCamera(!camera);
      setCameraError("");
    } catch { setCameraError("Camera permission denied or unavailable."); }
  }

  async function toggleScreenShare() {
    const room = roomRef.current;
    if (!room || !connected) { setCameraError("Please wait for the call to connect."); return; }
    try {
      await room.localParticipant.setScreenShareEnabled(!sharing);
      setSharing(!sharing);
      setCameraError("");
    } catch { setCameraError("Screen sharing was cancelled or unavailable."); }
  }

  async function copyMeetingCode() {
    if (!meetingCode) { setCameraError("No meeting code is available."); return; }
    try {
      await navigator.clipboard.writeText(meetingCode);
      setCopied(true);
      setCameraError("");
      window.setTimeout(() => setCopied(false), 2000);
    } catch { setCameraError("Could not copy the meeting code."); }
  }

  async function endCall() {
    await roomRef.current?.disconnect();
    roomRef.current = null;
    await onEndCall();
  }

  const time = `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
  const invitedFriendIds = new Set(roomPeople.map(person => person.user_id));

  return (
    <div className="call-page">
      <header className="meeting-header">
        <div className="meeting-brand">
          <h1>link<span>up</span></h1>
          <div className="meeting-divider" />
          <div><strong>Meeting room</strong><p>VIDEO CALL</p></div>
        </div>
        <div className="meeting-info">
          <span className="meeting-live-dot" /><span>{time}</span>
          <span className="meeting-status">{connected ? "Connected" : "Connecting..."}</span>
        </div>
      </header>

      <main className="meeting-layout">
        <section className="meeting-stage">
          <div className="stage-heading">
            <div><span className="stage-label">LINK UP MEETING</span><h2>Your meeting</h2></div>
            <div className="participant-count"><span>●</span> {participantCount} participant{participantCount === 1 ? "" : "s"}</div>
          </div>

          <div className="meeting-code-card">
            <div><span className="meeting-code-label">MEETING CODE</span><strong className="meeting-code-value">{meetingCode || "Loading..."}</strong></div>
            <button className="copy-code-button" onClick={copyMeetingCode} disabled={!meetingCode}>{copied ? "Copied!" : "Copy code"}</button>
          </div>

          <div className="video-grid">
            <div className="video-tile main-tile">
              {camera ? <video ref={videoRef} autoPlay playsInline muted className="camera-video" /> : (
                <div className="camera-placeholder"><div className="large-avatar">C</div><h2>Your camera is off</h2><p>Turn on your camera to appear in the meeting.</p></div>
              )}
              {sharing && <div className="sharing-label"><span>▣</span> You're sharing your screen</div>}
              <div className="video-name"><span className="video-name-dot" />You</div>
            </div>
            <div ref={remoteMediaRef} className="remote-media-container" />
          </div>

          <div className="waiting-message"><span className="waiting-dot" />{participantCount === 1 ? "You're the only person in this meeting right now." : `${participantCount} people are in this meeting.`}</div>
        </section>

        {(participantsOpen || chatOpen) && (
          <aside className="meeting-panel">
            <div className="panel-header">
              <h2>{participantsOpen ? "People" : "In-call messages"}</h2>
              <button className="panel-close" onClick={() => { setParticipantsOpen(false); setChatOpen(false); }} aria-label="Close panel">×</button>
            </div>

            {participantsOpen ? (
              <div className="people-panel-content">
                <div className="participant-entry"><div className="small-avatar">C</div><div><strong>You</strong><p>{isHost ? "Meeting host" : "You"}</p></div></div>
                {roomPeople.filter(person => person.user_id !== currentUserId).map(person => (
                  <div className="participant-entry" key={person.id}>
                    <div className="small-avatar">{(person.profile?.display_name || person.profile?.username || "?")[0].toUpperCase()}</div>
                    <div><strong>{person.profile?.display_name || person.profile?.username || "Link Up user"}</strong><p>{person.status === "accepted" ? "In this call" : person.status === "host_invited" ? "Invitation pending" : person.status === "invited" ? "Join request pending" : person.status}</p></div>
                  </div>
                ))}
                {peopleLoading && <p className="muted">Refreshing participants...</p>}
                {isHost && (
                  <div className="invite-friends-section">
                    <h3>Invite a friend</h3>
                    {friends.length === 0 ? <p className="muted">You don't have any friends to invite yet.</p> : friends.map(friend => (
                      <div className="friend-invite-row" key={friend.user_id}>
                        <div><strong>{friend.display_name || friend.username || "Friend"}</strong><p>@{friend.username || "unknown"}</p></div>
                        <button onClick={() => inviteFriend(friend)} disabled={!!inviteBusy || invitedFriendIds.has(friend.user_id)}>
                          {inviteBusy === friend.user_id ? "Sending..." : invitedFriendIds.has(friend.user_id) ? "Invited" : "Invite"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {inviteMessage && <p className="auth-message">{inviteMessage}</p>}
                <button className="clear-message" onClick={loadRoomPeople} disabled={peopleLoading}>Refresh people</button>
              </div>
            ) : (
              <div className="chat-content">
                <p className="chat-empty">Messages will appear here once chat is connected.</p>
                <input placeholder="Write a message..." value={message} onChange={e => setMessage(e.target.value)} />
                <button className="clear-message" onClick={() => setMessage("")}>Clear</button>
              </div>
            )}
          </aside>
        )}
      </main>

      {cameraError && <div className="call-error">{cameraError}</div>}

      <footer className="meeting-toolbar">
        <div className="toolbar-left"><span className="toolbar-time">{time}</span></div>
        <div className="toolbar-controls">
          <button className={`control-button ${muted ? "control-active" : ""}`} onClick={toggleMute} title={muted ? "Unmute" : "Mute"} aria-label={muted ? "Unmute" : "Mute"}>{muted ? "♩̸" : "♩"}<span>{muted ? "Unmute" : "Mute"}</span></button>
          <button className={`control-button ${!camera ? "control-active" : ""}`} onClick={toggleCamera} title={camera ? "Turn camera off" : "Turn camera on"} aria-label={camera ? "Turn camera off" : "Turn camera on"}>▣<span>{camera ? "Camera off" : "Camera on"}</span></button>
          <button className={`control-button ${sharing ? "control-active" : ""}`} onClick={toggleScreenShare} title={sharing ? "Stop sharing" : "Share screen"} aria-label={sharing ? "Stop sharing" : "Share screen"}>▤<span>{sharing ? "Stop sharing" : "Share screen"}</span></button>
          <button className={`control-button ${participantsOpen ? "control-selected" : ""}`} onClick={() => { setParticipantsOpen(!participantsOpen); setChatOpen(false); if (!participantsOpen) void loadRoomPeople(); }} title="People" aria-label="People">♧<span>People</span></button>
          <button className={`control-button ${chatOpen ? "control-selected" : ""}`} onClick={() => { setChatOpen(!chatOpen); setParticipantsOpen(false); }} title="Chat" aria-label="Chat">▤<span>Chat</span></button>
          <button className="end-call-button" onClick={endCall} title="End call" aria-label="End call"><span className="end-call-icon">☎</span><span className="end-call-label">End call</span></button>
        </div>
        <div className="toolbar-right"><span className="toolbar-brand">LINK UP</span></div>
      </footer>
    </div>
  );
}
