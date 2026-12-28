const loginScreen = document.getElementById('login-screen');
const loginForm = document.getElementById('login-form');
const loginButton = document.getElementById('login-button');
const loginError = document.getElementById('login-error');
const logoutButton = document.getElementById('logout-button');
const userEmail = document.getElementById('user-email');

// Controla a interface conforme a sessão

// Carrega o progresso do usuário
async function loadProgress(userId, version) {

    const { data, error } = await supabaseClient
        .from('module_progress')
        .select('module_id, completed')
        .eq('user_id', userId);

    if (error) {
        console.error('Erro ao carregar progresso:', error);
        return false;
    }

    const savedProgress = {};

    data.forEach((item) => {
        savedProgress[item.module_id] = item.completed;
    });

    if (version !== authVersion) return false;

    window.setStudyProgress(savedProgress);

    return true;
}



async function loadAnswers(userId, version) {

    const { data, error } = await supabaseClient
        .from('answers')
        .select('question_id, answer')
        .eq('user_id', userId);

    if (error) {
        console.error('Erro ao carregar respostas:', error);
        return false;
    }

    const savedAnswers = {};

    data.forEach(row => {
        savedAnswers[row.question_id] = row.answer;
    });

    if (version !== authVersion) return false;

    window.setStudyAnswers(savedAnswers);

    return true;
}


function updateInterface(session) {
    const authenticated = Boolean(session);

    document.body.classList.toggle(
        'authenticated',
        authenticated
    );

    loginScreen.hidden = authenticated;

    userEmail.textContent = session?.user?.email || '';

    if (authenticated) {
        loginForm.reset();
        loginError.textContent = '';
    }
}

// Realiza o login
loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    loginButton.disabled = true;
    loginButton.textContent = 'Entrando...';
    loginError.textContent = '';

    try {
        const { error } = await supabaseClient.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            loginError.textContent =
                'Não foi possível entrar. Verifique suas credenciais.';
        }
    } catch (error) {
        loginError.textContent =
            'Erro de conexão. Tente novamente.';
    } finally {
        loginButton.disabled = false;
        loginButton.textContent = 'Entrar';
    }
});


// Realiza o logout
logoutButton.addEventListener('click', async () => {

    if (window.hasPendingStudyWrites()) {
        alert(
            'Existem alterações ainda não salvas. ' +
            'Aguarde a confirmação ou tente salvar novamente.'
        );
        return;
    }

    const main = document.querySelector('main');
    const aside = document.querySelector('aside');

    main.inert = true;
    aside.inert = true;

    try {

        const { error } = await supabaseClient.auth.signOut();

        if (error) throw error;

    } catch (error) {

        console.error('Erro ao sair:', error);
        alert('Não foi possível sair. Tente novamente.');

    } finally {

        main.inert = false;
        aside.inert = false;

    }

});


// Monitora mudanças na autenticação


let authVersion = 0;
let activeUserId = null;

supabaseClient.auth.onAuthStateChange((event, session) => {

    if (!['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) {
        return;
    }

    const userId = session?.user?.id || null;

    if (event === 'SIGNED_IN' && userId === activeUserId) {
        return;
    }

    const version = ++authVersion;
    activeUserId = userId;

    updateInterface(null);
    window.setStudyProgress({});
    window.setStudyAnswers({});
    window.pendingDrafts.clear();

    if (session) {
        setTimeout(async () => {

            if (version !== authVersion) return;

            try {
                const [progressLoaded, answersLoaded] =
                    await Promise.all([
                        loadProgress(userId, version),
                        loadAnswers(userId, version)
                    ]);

                if (version !== authVersion) return;

                if (progressLoaded && answersLoaded) {
                    updateInterface(session);
                } else {
                    activeUserId = null;
                    loginError.textContent =
                        'Erro ao carregar os estudos. Atualize a página.';
                }
            } catch (error) {
                if (version !== authVersion) return;

                activeUserId = null;
                console.error(error);
                loginError.textContent =
                    'Erro ao carregar os estudos. Atualize a página.';
            }

        }, 0);
    }

});

window.saveStudyProgress = async function (moduleId, completed) {

    const version = authVersion;

    const { data: { session } } =
        await supabaseClient.auth.getSession();

    if (!session || version !== authVersion) {
        throw new Error('Sessão indisponível.');
    }

    const { error } = await supabaseClient
        .from('module_progress')
        .upsert({
            user_id: session.user.id,
            module_id: moduleId,
            completed: completed
        });

    if (error) {
        throw error;
    }
};


window.saveStudyAnswer = async function (questionId, answer) {

    const version = authVersion;

    const { data: { session } } =
        await supabaseClient.auth.getSession();

    if (!session || version !== authVersion) {
        throw new Error('Sessão indisponível.');
    }

    const { error } = await supabaseClient
        .from('answers')
        .upsert({
            user_id: session.user.id,
            question_id: questionId,
            answer: answer
        });

    if (error) {
        throw error;
    }
};


window.resetStudyData = async function () {

    const version = authVersion;

    const { data: { session } } =
        await supabaseClient.auth.getSession();

    if (!session || version !== authVersion) {
        throw new Error('Sessão indisponível.');
    }

    const { error } = await supabaseClient
        .rpc('reset_study');

    if (error) {
        throw error;
    }

};


const pendingWrites = new Set();


window.pendingDrafts = new Set();

window.hasPendingStudyWrites = function () {
    return pendingWrites.size > 0 ||
           window.pendingDrafts.size > 0;
};


function trackWrite(saveFunction) {

    return function (...args) {

        const operation = saveFunction(...args);

        pendingWrites.add(operation);

        operation.then(
            () => pendingWrites.delete(operation),
            () => pendingWrites.delete(operation)
        );

        return operation;

    };

}

window.saveStudyProgress =
    trackWrite(window.saveStudyProgress);

window.saveStudyAnswer =
    trackWrite(window.saveStudyAnswer);

window.waitForStudyWrites = async function () {

    await Promise.allSettled([...pendingWrites]);

};


// Protege alterações ainda não salvas
window.addEventListener('beforeunload', (event) => {

    if (window.hasPendingStudyWrites()) {
        event.preventDefault();
        event.returnValue = '';
    }

});
