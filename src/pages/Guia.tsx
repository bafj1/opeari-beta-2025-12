import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';

// ── Opeari en español (Build #9) ──────────────────────────────────
// The one-page Spanish explainer that sits beside the Terms: how
// Opeari works and what a member accepts, in plain Spanish. It is
// a reading aid, and it says so — the full Terms (in English) are
// the document that applies. Written for a Spanish-first sitter
// deciding whether to join and what her first care day looks like.

const Guia = () => {
    return (
        <>
            <Helmet>
                <title>Opeari en español | Opeari</title>
                <meta
                    name="description"
                    content="Cómo funciona Opeari y qué aceptas al unirte, explicado en español: la lista de espera, tu tarifa, el día del cuidado, la seguridad y tu privacidad."
                />
            </Helmet>

            {/* Hero */}
            <section className="bg-[#fffaf5] px-6 py-16 md:py-20 text-center">
                <div className="max-w-4xl mx-auto">
                    <h1 className="text-3xl md:text-5xl font-bold text-[#1e6b4e] mb-6">Opeari en español</h1>
                    <p className="text-lg text-[#4A6163] max-w-2xl mx-auto">
                        Cómo funciona Opeari y qué aceptas al unirte, en palabras simples.
                    </p>
                </div>
            </section>

            {/* Content */}
            <section className="px-6 py-16 bg-white min-h-screen">
                <div className="max-w-3xl mx-auto space-y-12 text-[#4A6163] leading-relaxed">

                    <section>
                        <p className="mb-4">
                            Este resumen te ayuda a entender Opeari antes de unirte. Es una guía de lectura:
                            los Términos completos están en inglés y son el documento que aplica.{' '}
                            <Link to="/terms" className="text-[#1e6b4e] font-semibold hover:underline">
                                Leer los Términos completos en inglés
                            </Link>
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Qué es Opeari</h2>
                        <p className="mb-4">
                            Opeari es una comunidad privada y pequeña que ayuda a las familias y a las cuidadoras
                            a organizar el cuidado de los niños con personas que ya conocen y en las que confían.
                            No es una agencia y no es un mercado abierto: nadie entra sin aprobación.
                        </p>
                        <p>
                            Revisamos y aprobamos a cada miembro personalmente. La confianza viene
                            de las recomendaciones de la propia comunidad.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Cómo entras</h2>
                        <p className="mb-4">
                            Las cuidadoras entran a Opeari por la recomendación de una familia a la que ya
                            cuidaron. Al anotarte en la lista de espera, puedes indicar qué familia puede
                            responder por ti; revisamos cada recomendación personalmente.
                        </p>
                        <p className="mb-4">
                            Cuando aprobamos tu cuenta, recibes un correo de bienvenida con una contraseña
                            temporal para entrar. Puedes cambiar esa contraseña en Ajustes cuando quieras.
                        </p>
                        <p>
                            En Ajustes también puedes elegir Español como tu idioma: las pantallas de cuidadora,
                            la página del día de cuidado y los correos de Opeari llegarán en español.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">El día del cuidado</h2>
                        <p className="mb-4">
                            Una familia te envía una solicitud con el día, la hora, el vecindario y la cantidad
                            de niños con sus edades. Tú aceptas o rechazas. La dirección y los detalles de la
                            casa se desbloquean solo cuando aceptas, en la página del cuidado.
                        </p>
                        <p className="mb-4">
                            Ese día, la misma página tiene todo: la información de cada niño, los contactos de
                            emergencia y el espacio para publicar novedades y fotos para la familia. Al final
                            del cuidado, compartes un resumen del día.
                        </p>
                        <p>
                            Si algo urgente pasa (una enfermedad, una lesión o un problema en la casa), la página
                            tiene un aviso urgente que envía un correo a los padres de inmediato.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Tu tarifa y los pagos</h2>
                        <p className="mb-4">
                            Tú pones tu propia tarifa en tu perfil, y tú decides a qué trabajos decir que sí.
                            La familia te paga directamente a ti: Opeari no se queda con ninguna parte de tu pago.
                        </p>
                        <p>
                            Si una familia cancela dentro de las 24 horas previas al inicio, recomendamos que la
                            familia te envíe 1 hora a tu tarifa como cortesía, pagada directamente a ti, por
                            ejemplo por Venmo o Zelle. Es una recomendación, no una obligación: Opeari no
                            puede exigirla ni la cobra.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Seguridad</h2>
                        <p className="mb-4">
                            Antes de cada cuidado, revisa las alergias de cada niño en la parte superior de la
                            página del cuidado. Esa información la escribe la familia, tal como la escribió.
                        </p>
                        <p>
                            En una emergencia, llama primero al 911 y después a los padres. Los contactos de
                            emergencia de la familia están en la misma página.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Tu privacidad</h2>
                        <p className="mb-4">
                            Tu número de teléfono y tu correo no se muestran en tu perfil. Dentro de los mensajes
                            de Opeari, los números y correos que se escriben se ocultan automáticamente.
                        </p>
                        <p>
                            El día del cuidado, si quieres, puedes compartir tu número solo por ese día con la
                            familia de esa reserva. Deja de compartirse al final del día.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Lo que Opeari no hace</h2>
                        <p className="mb-4">
                            Opeari no es tu empleador: organiza el cuidado entre familias y cuidadoras que se
                            eligen entre sí. Por ahora, Opeari no realiza verificaciones de antecedentes; la
                            confianza viene de las recomendaciones y de la revisión personal de cada miembro.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Tu cuenta</h2>
                        <p className="mb-4">
                            Puedes pedir la eliminación de tu cuenta en Ajustes. La eliminación se programa a
                            30 días: si vuelves a entrar en ese tiempo, puedes cancelarla y nada se borra.
                            Después de los 30 días, tu perfil y tus datos se eliminan de forma permanente.
                        </p>
                        <p>
                            ¿Preguntas? Escribe a support@opeari.com.
                        </p>
                    </section>

                    <section>
                        <p className="text-sm">
                            Última actualización: diciembre de 2026.{' '}
                            <Link to="/terms" className="text-[#1e6b4e] font-semibold hover:underline">
                                Términos completos en inglés
                            </Link>
                        </p>
                    </section>

                </div>
            </section>
        </>
    );
};

export default Guia;
